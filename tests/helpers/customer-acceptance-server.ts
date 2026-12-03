import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { once } from "node:events";
import { createWriteStream } from "node:fs";
import { resolve } from "node:path";
import { createServer } from "node:net";
import { randomBytes } from "node:crypto";

export const acceptanceBase = "http://127.0.0.1:3201";
export async function stopAcceptanceChild(child?: ReturnType<typeof spawn>) {
  if (child?.pid && child.exitCode === null && child.signalCode === null) {
    const closed = once(child, "exit");
    child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 15000);
    try {
      await closed;
    } finally {
      clearTimeout(timer);
    }
  }
}
export async function acceptancePortAvailable(port = 3201) {
  const probe = createServer();
  await new Promise<void>((r, reject) => {
    probe.once("error", reject);
    probe.listen(port, "127.0.0.1", r);
  });
  await new Promise<void>((r) => probe.close(() => r()));
}
export async function acceptanceServer() {
  const preload = resolve("tests/helpers/customer-acceptance-transport.mjs");
  execFileSync(
    process.execPath,
    ["--import", preload, "node_modules/next/dist/bin/next", "build", "--webpack"],
    { env: process.env, stdio: "inherit", timeout: 360000 },
  );
  let child: ReturnType<typeof spawn> | undefined;
  let closing = false;
  let closePromise: Promise<void> | undefined;
  const log = createWriteStream(".local/d4c-next.log", { flags: "a", mode: 0o600 });
  async function stop() {
    await stopAcceptanceChild(child);
    child = undefined;
  }
  async function restart(overrides: Partial<NodeJS.ProcessEnv> = {}) {
    if (closing) throw Error("Acceptance server is closing");
    await stop();
    await acceptancePortAvailable();
    if (closing) throw Error("Acceptance server is closing");
    const run = randomBytes(16).toString("hex");
    child = spawn(
      process.execPath,
      [
        "--import",
        preload,
        "node_modules/next/dist/bin/next",
        "start",
        "--hostname",
        "127.0.0.1",
        "--port",
        "3201",
      ],
      {
        env: { ...process.env, ...overrides, HUA_CRM_HTTP_RUN: run },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.stdout?.pipe(log, { end: false });
    child.stderr?.pipe(log, { end: false });
    const deadline = Date.now() + 90000;
    while (true) {
      if (child.exitCode !== null || child.signalCode !== null)
        throw Error("Acceptance Next exited; inspect private log");
      const r = await fetch(acceptanceBase + "/api/customer/access?resource=grants").catch(
        () => null,
      );
      if (r?.status === 401 && r.headers.get("x-hua-acceptance-run") === run) break;
      assert.ok(Date.now() < deadline, "Acceptance Next readiness");
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  return {
    processID: () => child?.pid,
    restart,
    close: () => {
      closing = true;
      return (closePromise ??= (async () => {
        await stop();
        await new Promise<void>((r) => log.end(r));
      })());
    },
  };
}

export function acceptancePost(path: string, body: unknown, headers: Record<string, string> = {}) {
  return fetch(acceptanceBase + path, {
    method: "POST",
    headers: { origin: acceptanceBase, "content-type": "application/json", ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}
