import { lstatSync, mkdtempSync, realpathSync } from "node:fs";
import { lstat, realpath, rm, mkdtemp, rename, rmdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";

type BrowserProcess = {
  pid?: number;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  kill: (signal: NodeJS.Signals) => boolean;
  once: (event: "close", listener: () => void) => unknown;
  on: (event: "error", listener: (error: Error) => void) => unknown;
  removeListener: (event: "error", listener: (error: Error) => void) => unknown;
};

export function ownedBrowserProfile() {
  const directory = realpathSync(mkdtempSync(join(tmpdir(), "hua-access-ui-")));
  const identity = lstatSync(directory);
  let tracked = false;
  return {
    directory,
    // Bind synchronously after spawn, before close can be emitted.
    track(child: BrowserProcess, { graceMs = 3000, closeMs = 3000 } = {}) {
      if (
        tracked ||
        [graceMs, closeMs].some((ms) => !Number.isSafeInteger(ms) || ms < 1 || ms > 3000)
      )
        throw Error("Browser profile tracking rejected");
      tracked = true;
      let done = false;
      let processError: Error | undefined;
      const onError = (error: Error) => {
        processError ??= error;
      };
      const closed = new Promise<void>((resolve) => {
        child.once("close", () => {
          done = true;
          child.removeListener("error", onError);
          resolve();
        });
      });
      child.on("error", onError);
      const active = () => !done && child.exitCode === null && child.signalCode === null;
      const signal = (name: NodeJS.Signals) => {
        try {
          if (!child.kill(name) && active()) onError(Error("Browser " + name + " refused"));
        } catch (error) {
          onError(error instanceof Error ? error : Error("Browser signal failed"));
        }
      };
      let pending: Promise<void> | undefined;
      function close(previousFailure?: unknown) {
        if (pending) return pending;
        pending = (async () => {
          let timer: ReturnType<typeof setTimeout> | undefined;
          let deadline: ReturnType<typeof setTimeout> | undefined;
          try {
            if (active() && child.pid !== undefined) {
              signal("SIGTERM");
              timer = setTimeout(() => {
                if (active()) signal("SIGKILL");
              }, graceMs);
            }
            await Promise.race([
              closed,
              new Promise<never>((_, reject) => {
                deadline = setTimeout(
                  () => reject(processError ?? Error("Browser close unconfirmed")),
                  graceMs + closeMs,
                );
              }),
            ]);
          } finally {
            clearTimeout(timer);
            clearTimeout(deadline);
          }
          let current;
          try {
            current = await lstat(directory);
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ENOENT") {
              if (processError) throw processError;
              return;
            }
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
          const quarantine = await mkdtemp(join(dirname(directory), "hua-browser-disposal-"));
          const retained = join(quarantine, "profile");
          await rename(directory, retained);
          const moved = await lstat(retained);
          if (
            !moved.isDirectory() ||
            moved.dev !== identity.dev ||
            moved.ino !== identity.ino ||
            moved.uid !== identity.uid ||
            (moved.mode & 0o077) !== 0 ||
            (await realpath(retained)) !== retained
          )
            throw Error("Browser profile identity changed; retained at " + retained);
          await rm(retained, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
          await rmdir(quarantine);
          if (processError) throw processError;
        })().catch((error) => {
          const failures = [
            ...new Set(
              [previousFailure, processError, error].filter((value) => value !== undefined),
            ),
          ];
          if (failures.length > 1)
            throw new AggregateError(failures, "Browser test and cleanup failed");
          throw failures[0];
        });
        return pending;
      }
      return Object.assign(close, {
        assertHealthy: () => {
          if (processError) throw processError;
          if (done) throw Error("Browser exited before readiness");
        },
      });
    },
  };
}
