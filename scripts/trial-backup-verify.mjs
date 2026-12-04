import path from "node:path";
import { pathToFileURL } from "node:url";
import { privateRead } from "./lib/trial-backup-bundle.mjs";
import { parseReaderRecord, readerConfig } from "./lib/trial-backup-reader-config.mjs";
import { backupStore } from "./lib/trial-backup-store.mjs";
import { BackupVerificationError, verifyBackupRead } from "./lib/trial-backup-verify.mjs";
import { sha256 } from "./lib/trial-backup-config.mjs";

export async function main({
  args = process.argv.slice(2),
  env = process.env,
  makeStore = backupStore,
  now = () => new Date(),
  write = (line) => console.log(line),
  signal = AbortSignal.timeout(60000),
} = {}) {
  let evidence;
  let context;
  try {
    signal.throwIfAborted();
    if (args.length !== 2 || args[0] !== "--approval" || !path.isAbsolute(args[1])) throw Error();
    const record = parseReaderRecord(await privateRead(args[1], 16384));
    const config = readerConfig(env, record);
    signal.throwIfAborted();
    const store = makeStore(config, true);
    context = { accountEndpointSHA256: sha256(config.endpoint), bucket: config.bucket };
    let receipt;
    let failed = false;
    try {
      receipt = {
        ...(await verifyBackupRead(store, record, { now: now(), signal })),
        ...context,
      };
      evidence = { ...receipt, ok: false, stage: "close" };
    } catch (error) {
      failed = true;
      if (error instanceof BackupVerificationError) evidence = error.evidence;
    } finally {
      try {
        await store.close();
      } catch {
        failed = true;
        evidence = { ...evidence, ok: false, stage: evidence?.stage || "close", closeFailed: true };
      }
    }
    if (failed || !receipt) throw new BackupVerificationError(evidence);
    evidence.stage = "output";
    signal.throwIfAborted();
    await write(JSON.stringify(receipt));
    return receipt;
  } catch {
    throw new BackupVerificationError(
      evidence ? { ...evidence, ...context, ok: false } : undefined,
    );
  }
}

export async function runCLI(options = {}, report = (line) => console.error(line)) {
  try {
    await main(options);
    return 0;
  } catch (error) {
    if (error instanceof BackupVerificationError && error.evidence)
      report(JSON.stringify(error.evidence));
    report("Backup verification failed");
    return 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once("SIGINT", abort);
  process.once("SIGTERM", abort);
  runCLI({ signal: AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]) })
    .then(
      (code) => {
        process.exitCode = code;
      },
      () => {
        process.exitCode = 1;
      },
    )
    .finally(() => {
      process.removeListener("SIGINT", abort);
      process.removeListener("SIGTERM", abort);
    });
}
