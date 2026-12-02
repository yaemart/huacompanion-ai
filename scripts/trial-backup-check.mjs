import { pathToFileURL } from "node:url";
import { backupConfig } from "./lib/trial-backup-config.mjs";
import { backupStore } from "./lib/trial-backup-store.mjs";
import { checkLatestBackup } from "./lib/trial-backup-check.mjs";
export async function main(env = process.env) {
  const config = backupConfig(env, true);
  const store = backupStore(config, true);
  try {
    console.log(JSON.stringify(await checkLatestBackup(store)));
  } finally {
    store.close();
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  main().catch(() => {
    console.error("Backup check failed");
    process.exitCode = 1;
  });
