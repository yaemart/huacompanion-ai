import http from "node:http";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { setTimeout as delay } from "node:timers/promises";
import { trialAccess } from "../../src/lib/trial-access.ts";

export function createGateway({ env }) {
  let target;
  let maintenance = true;
  const answer = (res, status, body, extra = {}) => {
    res.writeHead(status, {
      "Cache-Control": "private, no-store",
      "X-Robots-Tag": "noindex, nofollow",
      ...extra,
    });
    res.end(body);
  };
  const server = http.createServer((req, res) => {
    if (!req.url?.startsWith("/") || req.url.startsWith("//"))
      return answer(res, 400, "Bad request");
    const pathname = new URL(req.url, "http://internal").pathname.replace(/\/+$/, "");
    if (pathname === "/api/health" && ["GET", "HEAD"].includes(req.method))
      return answer(res, 200, req.method === "HEAD" ? undefined : "ok");
    if (maintenance || !target) return answer(res, 503, "Trial unavailable");
    const access = trialAccess(
      typeof req.headers.authorization === "string" ? req.headers.authorization : null,
      env,
    );
    if (access !== "allowed")
      return answer(
        res,
        access === "unauthorized" ? 401 : 503,
        "Restricted trial",
        access === "unauthorized"
          ? { "WWW-Authenticate": 'Basic realm="Hua trial", charset="UTF-8"' }
          : {},
      );
    // Preserve the origin Host and authentication for Next's existing gate and origin checks.
    const headers = { ...req.headers };
    for (const name of [
      "connection",
      "upgrade",
      "proxy-authorization",
      "proxy-authenticate",
      "keep-alive",
    ])
      delete headers[name];
    const upstream = http.request(
      { hostname: "127.0.0.1", port: target, path: req.url, method: req.method, headers },
      (response) => {
        const h = {
          ...response.headers,
          "cache-control": "private, no-store",
          "x-robots-tag": "noindex, nofollow",
        };
        delete h.connection;
        res.writeHead(response.statusCode || 502, h);
        response.pipe(res);
        response.on("error", () => res.destroy());
      },
    );
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > 16 * 1024 * 1024) {
        upstream.destroy();
        if (!res.headersSent) answer(res, 413, "Request too large");
      }
    });
    req.on("aborted", () => upstream.destroy());
    res.on("close", () => upstream.destroy());
    upstream.on("error", () => {
      if (!res.headersSent) answer(res, 503, "Trial unavailable");
      else res.destroy();
    });
    req.pipe(upstream);
  });
  server.headersTimeout = 15000;
  server.requestTimeout = 60000;
  server.on("upgrade", (_req, socket) => socket.destroy());
  return {
    server,
    maintain: () => {
      maintenance = true;
    },
    ready: (port) => {
      target = port;
      maintenance = false;
    },
  };
}
export function nextSupervisor({
  env,
  cwd = process.cwd(),
  internalPort = 10001,
  spawnProcess = spawn,
  onUnexpectedExit = () => {},
}) {
  let child;
  let exit;
  let stopping = false;
  const childEnv = Object.fromEntries(
    Object.entries(env).filter(([key]) => !key.startsWith("TRIAL_BACKUP_")),
  );
  return {
    async start() {
      if (child && child.exitCode === null && child.signalCode === null)
        throw Error("Next already running");
      stopping = false;
      child = spawnProcess(
        process.execPath,
        [
          "node_modules/next/dist/bin/next",
          "start",
          "--hostname",
          "127.0.0.1",
          "--port",
          String(internalPort),
        ],
        { cwd, env: childEnv, stdio: "ignore" },
      );
      child.once("exit", () => {
        if (!stopping) onUnexpectedExit();
      });
      exit = once(child, "exit");
      // Avoid unhandled rejections if spawn fails before the readiness loop completes.
      exit.catch(() => {});
      const controller = AbortSignal.timeout(60000);
      for (;;) {
        if (child.exitCode !== null || child.signalCode !== null)
          throw Error("Next startup failed");
        controller.throwIfAborted();
        try {
          const r = await fetch(`http://127.0.0.1:${internalPort}/api/health`, {
            signal: AbortSignal.timeout(1000),
          });
          if (r.ok) return internalPort;
        } catch {}
        await delay(250, undefined, { signal: controller });
      }
    },
    async stop(signal = AbortSignal.timeout(15000)) {
      if (!child || child.exitCode !== null || child.signalCode !== null) return;
      stopping = true;
      child.kill("SIGTERM");
      const kill = () => child.kill("SIGKILL");
      signal.addEventListener("abort", kill, { once: true });
      const timer = setTimeout(kill, 10000);
      try {
        await exit;
      } finally {
        clearTimeout(timer);
        signal.removeEventListener("abort", kill);
      }
    },
  };
}
