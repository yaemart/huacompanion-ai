import type { ChildProcess } from "node:child_process";
import { rmSync } from "node:fs";

export async function stopEntryBrowser(child: ChildProcess, dir: string) {
  const signalGroup = (signal: NodeJS.Signals) => {
    try {
      if (process.platform !== "win32" && child.pid) process.kill(-child.pid, signal);
      else child.kill(signal);
    } catch {
      /* this owned process group has already exited */
    }
  };
  if (child.exitCode === null && child.signalCode === null) {
    const stopped = new Promise<void>((resolve) => child.once("exit", () => resolve()));
    signalGroup("SIGTERM");
    await Promise.race([stopped, new Promise((r) => setTimeout(r, 3000))]);
    if (child.exitCode === null && child.signalCode === null) {
      signalGroup("SIGKILL");
      await stopped;
    }
  }
  // Chrome descendants can outlive the leader and recreate a removed profile.
  signalGroup("SIGKILL");
  rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
}
