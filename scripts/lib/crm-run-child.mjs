import { spawn } from "node:child_process";

export function crmCancellation() {
  const controller = new AbortController();
  const stop = () => controller.abort(Error("CRM runner cancelled"));
  for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, stop);
  return {
    signal: controller.signal,
    dispose: () => {
      for (const signal of ["SIGINT", "SIGTERM"]) process.off(signal, stop);
    },
  };
}

export async function runCRMChild(args, options = {}) {
  const { timeout = 600000, killGrace = 20000, signal: supplied, ...spawnOptions } = options;
  const owner = supplied ? undefined : crmCancellation();
  const signal = supplied ?? owner.signal;
  try {
    signal.throwIfAborted();
    await new Promise((resolve, reject) => {
      const child = spawn(process.execPath, args, {
        ...spawnOptions,
        detached: process.platform !== "win32",
      });
      let stopped = false,
        force;
      const killGroup = () => {
        if (!child.pid) return;
        try {
          if (process.platform === "win32") child.kill("SIGKILL");
          else process.kill(-child.pid, "SIGKILL");
        } catch {
          /* already exited */
        }
      };
      const stop = () => {
        stopped = true;
        child.kill("SIGTERM");
        force ??= setTimeout(killGroup, killGrace);
      };
      const timer = setTimeout(stop, timeout);
      signal.addEventListener("abort", stop, { once: true });
      const finish = (error) => {
        clearTimeout(timer);
        clearTimeout(force);
        signal.removeEventListener("abort", stop);
        if (error) {
          killGroup();
          reject(error);
        } else resolve();
      };
      child.once("error", finish);
      child.once("exit", (code) =>
        finish(
          !stopped && !signal.aborted && code === 0
            ? undefined
            : Error("CRM child cancelled or failed"),
        ),
      );
    });
  } finally {
    owner?.dispose();
  }
}
