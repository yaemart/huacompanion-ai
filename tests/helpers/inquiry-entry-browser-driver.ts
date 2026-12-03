import { debuggerPort } from "./browser-readiness.ts";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
type Result = { result?: { value?: unknown }; exceptionDetails?: unknown; data?: string };
export type EntryBrowser = {
  send: (method: string, params?: Record<string, unknown>) => Promise<Result>;
  evaluate: (source: string) => Promise<unknown>;
  until: (check: () => Promise<boolean>) => Promise<void>;
  click: (label: string) => Promise<void>;
};
export async function entryBodyText(evaluate: EntryBrowser["evaluate"], waitForBody = false) {
  return String(
    await evaluate(waitForBody ? "document.body?.innerText ?? ''" : "document.body.innerText"),
  );
}
export async function entryBrowserDriver(
  run: (d: EntryBrowser & { openPeer?: () => Promise<EntryBrowser> }) => Promise<void>,
  options: {
    signal?: AbortSignal;
    onReady?: (r: { pid: number; profile: string }) => Promise<void>;
  } = {},
) {
  options.signal?.throwIfAborted();
  const dir = mkdtempSync(join(tmpdir(), "hua-inquiry-entry-"));
  const executable =
    process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : "/usr/bin/google-chrome";
  const child = spawn(
    executable,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      "--remote-debugging-address=127.0.0.1",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-dev-shm-usage",
      ...(process.platform === "linux" ? ["--no-sandbox"] : []),
      "--user-data-dir=" + dir,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let socket: WebSocket | undefined;
  let abort = () => {};
  const cancelled = new Promise<never>((_resolve, reject) => {
    abort = () => reject(options.signal?.reason ?? Error("Browser cancelled"));
    options.signal?.addEventListener("abort", abort, { once: true });
  });
  const guard = <T>(promise: Promise<T>) =>
    options.signal ? Promise.race([promise, cancelled]) : promise;
  const until = async (check: () => Promise<boolean>) => {
    const end = Date.now() + 30000;
    while (!(await check())) {
      assert.ok(Date.now() < end, "D3a2h browser condition timed out");
      await new Promise((r) => setTimeout(r, 40));
    }
  };
  try {
    let port: number | undefined;
    await guard(
      until(async () => {
        if (!existsSync(join(dir, "DevToolsActivePort"))) return false;
        port = debuggerPort(readFileSync(join(dir, "DevToolsActivePort"), "utf8"));
        return port !== undefined;
      }),
    );
    const target = await (
      await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })
    ).json();
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await guard(
      new Promise<void>((resolve, reject) => {
        socket!.addEventListener("open", () => resolve(), { once: true });
        socket!.addEventListener("error", reject, { once: true });
      }),
    );
    let id = 0;
    const requests = new Map<
      number,
      { resolve: (v: Result) => void; reject: (e: Error) => void }
    >();
    socket.addEventListener("close", () => {
      for (const pending of requests.values()) pending.reject(Error("Browser connection closed"));
      requests.clear();
    });
    socket.addEventListener("message", (e) => {
      const message = JSON.parse(String(e.data)),
        pending = requests.get(message.id);
      if (!pending) return;
      requests.delete(message.id);
      if (message.error) pending.reject(Error(message.error.message));
      else pending.resolve(message.result);
    });
    const send = (method: string, params: Record<string, unknown> = {}, sessionId?: string) =>
      new Promise<Result>((resolve, reject) => {
        const key = ++id;
        requests.set(key, { resolve, reject });
        socket!.send(JSON.stringify({ id: key, method, params, sessionId }));
      });
    const client = (send: EntryBrowser["send"]): EntryBrowser => {
      const evaluate = async (expression: string) => {
        const r = await send("Runtime.evaluate", {
          expression,
          returnByValue: true,
          awaitPromise: true,
        });
        assert.ok(!r.exceptionDetails, "browser evaluation: " + JSON.stringify(r.exceptionDetails));
        return r.result?.value;
      };
      const click = async (label: string) => {
        assert.equal(
          await evaluate(
            `(()=>{const b=[...document.querySelectorAll('button,a')].find(x=>x.textContent.trim()===${JSON.stringify(label)});
          if(!b||b.disabled||b.closest('[inert]'))return false;b.click();return true;})()`,
          ),
          true,
          "enabled control " + label,
        );
      };
      return { send, evaluate, until, click };
    };
    await send("Page.enable");
    await send("Runtime.enable");
    await send("Network.enable");
    await send("Page.bringToFront");
    await guard(Promise.resolve(options.onReady?.({ pid: child.pid!, profile: dir })));
    await guard(
      run({
        ...client(send),
        openPeer: async () => {
          const target = (await send("Target.createTarget", { url: "about:blank" })) as unknown as {
            targetId: string;
          };
          const attached = (await send("Target.attachToTarget", {
            targetId: target.targetId,
            flatten: true,
          })) as unknown as { sessionId: string };
          const scoped = (method: string, params?: Record<string, unknown>) =>
            send(method, params, attached.sessionId);
          for (const method of ["Page.enable", "Runtime.enable", "Network.enable"])
            await scoped(method);
          return client(scoped);
        },
      }),
    );
  } finally {
    options.signal?.removeEventListener("abort", abort);
    socket?.close();
    if (child.exitCode === null && child.signalCode === null) {
      const stopped = new Promise<void>((resolve) => child.once("exit", () => resolve()));
      child.kill("SIGTERM");
      await Promise.race([stopped, new Promise((r) => setTimeout(r, 3000))]);
      if (child.exitCode === null && child.signalCode === null) {
        child.kill("SIGKILL");
        await stopped;
      }
    }
    rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  }
}
