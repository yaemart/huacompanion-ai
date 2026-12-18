import { spawn } from "node:child_process";

export function runOffline(
  executable,
  args,
  { env = {}, signal = AbortSignal.timeout(300000), limit = 67108864 } = {},
) {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const child = spawn(executable, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    const chunks = [];
    let size = 0;
    let failed = false;
    const stop = () => {
      failed = true;
      child.kill("SIGTERM");
    };
    signal?.addEventListener("abort", stop, { once: true });
    child.stdout.on("data", (bytes) => {
      size += bytes.length;
      if (size > limit) stop();
      else chunks.push(bytes);
    });
    // Never reflect SQL, paths, roles or credential-bearing arguments into errors.
    child.stderr.resume();
    child.once("error", () => {
      failed = true;
    });
    child.once("close", (code) => {
      signal?.removeEventListener("abort", stop);
      if (code !== 0 || failed || signal?.aborted) reject(Error("Offline subprocess failed"));
      else resolve(Buffer.concat(chunks));
    });
  });
}
