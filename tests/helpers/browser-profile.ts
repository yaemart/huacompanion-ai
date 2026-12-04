import { lstatSync, mkdtempSync, realpathSync } from "node:fs";
import { lstat, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

type BrowserProcess = {
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  kill: (signal: NodeJS.Signals) => boolean;
  once: (event: "close", listener: () => void) => unknown;
  on: (event: "error", listener: () => void) => unknown;
  removeListener: (event: "error", listener: () => void) => unknown;
};

export function ownedBrowserProfile() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "hua-access-ui-")));
  const identity = lstatSync(directory);
  let tracked = false;
  return {
    directory,
    // Bind synchronously after spawn, before close can be emitted.
    track(child: BrowserProcess, { graceMs = 3000 } = {}) {
      if (tracked || !Number.isSafeInteger(graceMs) || graceMs < 1 || graceMs > 3000)
        throw Error("Browser profile tracking rejected");
      tracked = true;
      let done = false;
      const closed = new Promise<void>((resolve) => {
        child.once("close", () => {
          done = true;
          resolve();
        });
      });
      const absorbError = () => {};
      child.on("error", absorbError);
      let pending: Promise<void> | undefined;
      return function close(previousFailure?: unknown) {
        if (pending) return pending;
        pending = (async () => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          try {
            if (!done && child.exitCode === null && child.signalCode === null) {
              child.kill("SIGTERM");
              timer = setTimeout(() => {
                if (!done && child.exitCode === null && child.signalCode === null)
                  child.kill("SIGKILL");
              }, graceMs);
            }
            await closed;
          } finally {
            clearTimeout(timer);
            child.removeListener("error", absorbError);
          }
          let current;
          try {
            current = await lstat(directory);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
            throw error;
          }
          if (
            !current.isDirectory() ||
            current.dev !== identity.dev ||
            current.ino !== identity.ino ||
            current.uid !== identity.uid ||
            current.uid !== process.getuid?.() ||
            (current.mode & 0o077) !== 0 ||
            (await realpath(directory)) !== directory
          )
            throw Error("Browser profile identity changed");
          await rm(directory, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
        })().catch((error) => {
          if (previousFailure !== undefined)
            throw new AggregateError([previousFailure, error], "Browser test and cleanup failed");
          throw error;
        });
        return pending;
      };
    },
  };
}
