import { assertRestoreRunner } from "../../scripts/lib/customer-access-restore.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import { resolve } from "node:path";
import pg from "pg";
const { sourceURL } = await assertRestoreRunner({ emptySource: true });
if (process.argv.includes("--write-db")) {
  const db = new pg.Client({ connectionString: sourceURL });
  try {
    await db.connect();
    await db.query("CREATE TABLE forbidden_guard_write (value int)");
  } finally {
    await db.end();
  }
}
if (process.argv.includes("--write-parent")) {
  await mkdir(resolve(".local/escaped"), { mode: 0o700 });
  await writeFile(resolve(".local/escaped/marker"), "fixture", { mode: 0o600, flag: "wx" });
}
console.log("PASS readonly restore entry probe allowed");
process.exit(0);
