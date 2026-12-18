import { pathToFileURL } from "node:url";
import { materialize } from "./lib/offline-backup-package.mjs";
import { offlineEnvironment } from "./lib/offline-backup-files.mjs";

export async function main(args = process.argv.slice(2), env = process.env, signal) {
  offlineEnvironment(env);
  if (
    args.length !== 6 ||
    args[0] !== "--approval" ||
    args[2] !== "--input" ||
    args[4] !== "--parent"
  )
    throw Error("Offline arguments rejected");
  return materialize({ approval: args[1], input: args[3], parent: args[5], signal });
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const controller = new AbortController();
  const stop = () => controller.abort();
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  main(
    process.argv.slice(2),
    process.env,
    AbortSignal.any([controller.signal, AbortSignal.timeout(60000)]),
  )
    .then(
      (result) => console.log(JSON.stringify(result)),
      () => {
        console.error("Offline materialization failed; incomplete evidence may remain");
        process.exitCode = 1;
      },
    )
    .finally(() => {
      process.removeListener("SIGINT", stop);
      process.removeListener("SIGTERM", stop);
    });
}
