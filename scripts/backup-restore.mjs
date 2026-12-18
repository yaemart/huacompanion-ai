import { pathToFileURL } from "node:url";
import { restoreOffline } from "./lib/offline-backup-restore.mjs";
import { offlineEnvironment } from "./lib/offline-backup-files.mjs";

export async function main(args = process.argv.slice(2), env = process.env, signal) {
  offlineEnvironment(env);
  if (
    args.length !== 6 ||
    args[0] !== "--bundle" ||
    args[2] !== "--parent" ||
    args[4] !== "--pg-bin"
  )
    throw Error("Offline arguments rejected");
  return restoreOffline({ bundle: args[1], parent: args[3], bin: args[5], signal });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  main(
    process.argv.slice(2),
    process.env,
    AbortSignal.any([controller.signal, AbortSignal.timeout(300000)]),
  )
    .then(
      (result) => console.log(JSON.stringify(result)),
      () => {
        console.error("Offline restore failed; private evidence and owned resources may remain");
        process.exitCode = 1;
      },
    )
    .finally(() => {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
    });
}
