import path from "node:path";
import { pathToFileURL } from "node:url";
import { privateRead } from "./lib/trial-backup-bundle.mjs";
import { readerConfig } from "./lib/trial-backup-reader-config.mjs";
import { backupStore } from "./lib/trial-backup-store.mjs";
import { verifyBackupRead } from "./lib/trial-backup-verify.mjs";
import { sha256 } from "./lib/trial-backup-config.mjs";

export async function main({
  args = process.argv.slice(2),
  env = process.env,
  makeStore = backupStore,
  now = () => new Date(),
  write = (line) => console.log(line),
  signal = AbortSignal.timeout(60000),
} = {}) {
  try {
    signal.throwIfAborted();
    if (args.length !== 2 || args[0] !== "--approval" || !path.isAbsolute(args[1])) throw Error();
    const record = JSON.parse((await privateRead(args[1], 16384)).toString());
    const config = readerConfig(env, record);
    signal.throwIfAborted();
    const store = makeStore(config, true);
    let receipt;
    try {
      receipt = {
        ...(await verifyBackupRead(store, record, { now: now(), signal })),
        accountEndpointSHA256: sha256(config.endpoint),
        bucket: config.bucket,
      };
    } finally {
      await store.close();
    }
    signal.throwIfAborted();
    await write(JSON.stringify(receipt));
    return receipt;
  } catch {
    throw Error("Backup verification failed");
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  main({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]) })
    .catch(() => {
      console.error("Backup verification failed");
      process.exitCode = 1;
    })
    .finally(() => {
      process.removeListener("SIGINT", abort);
      process.removeListener("SIGTERM", abort);
    });
}
