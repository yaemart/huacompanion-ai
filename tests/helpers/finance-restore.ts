import assert from "node:assert/strict";
import { createHmac, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, writeFile, readFile } from "node:fs/promises";
import { resolve, join } from "node:path";
import pg from "pg";
import sharp from "sharp";
import type { Payload } from "payload";
import type { FinanceReceipt } from "../../src/lib/finance/types";
import type { History } from "./finance-history";
import {
  assertRestoreRunner,
  captureCrmAccessRestore,
  restoreCrmAccess,
} from "../../scripts/lib/customer-access-restore.mjs";
import { databaseFingerprints } from "./database-fingerprints";

export type Replay = { old: History } & (
  | { caseID: number; receipt: FinanceReceipt }
  | { recovery: import("./finance-outflow-recovery").Recovery }
);
type Manifest = Replay & {
  cutoff: number;
  seal: string;
  targetOID: number;
  sourceOID: number;
  keyVersion: 1;
};
export type RestoreCheck = Manifest & { signature: string };
function manifestSignature(data: Manifest, secret: string) {
  return createHmac("sha256", secret)
    .update(JSON.stringify(["finance-restore-check-v1", data]))
    .digest("hex");
}
export function checkManifest(check: RestoreCheck, secret: string) {
  const { signature, ...data } = check;
  assert.equal(data.keyVersion, 1);
  assert.notEqual(data.sourceOID, data.targetOID);
  assert.equal(signature, manifestSignature(data, secret), "Unverified recovery checklist");
}

// Include the next serial position (including never-called sequences) and installed guards.
// Data hashes alone cannot detect a missing FK, disabled trigger or rolled-back sequence.
export async function inventorySeal(db: pg.Client, secret: string, cutoff: number) {
  const hash = createHmac("sha256", secret);
  const add = (v: unknown) => hash.update(JSON.stringify(v) + "\n");
  add(["finance-restore-v1", process.env.HUA_CRM_RESTORE_RUN_ID, cutoff]);
  add(await databaseFingerprints(db));
  const sequences = (
    await db.query("SELECT * FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename")
  ).rows;
  assert.ok(sequences.some((r) => r.sequencename === "finance_events_id_seq"));
  for (const s of sequences) {
    const name = '"' + s.sequencename.replaceAll('"', '""') + '"';
    add([s, (await db.query("SELECT last_value,is_called FROM public." + name)).rows[0]]);
  }
  const constraints = (
    await db.query(`SELECT c.relname,k.conname,k.convalidated,pg_get_constraintdef(k.oid) AS definition
 FROM pg_constraint k JOIN pg_class c ON c.oid=k.conrelid WHERE c.relnamespace='public'::regnamespace
 ORDER BY c.relname,k.conname`)
  ).rows;
  assert.ok(
    constraints.some(
      (r) => r.relname === "finance_receipts" && r.definition.includes("FOREIGN KEY"),
    ),
  );
  // PG15 reparses these legacy CHECKs during restore. Preserve every operand and literal.
  for (const row of constraints) {
    const definition = String(row.definition)
      .replace(
        /\(ARRAY\[('[\w-]+'::character varying(?:, '[\w-]+'::character varying)*)\]\)::text\[\]/g,
        (_, values: string) =>
          "ARRAY[" +
          values
            .split(", ")
            .map((v) => "(" + v + ")::text")
            .join(", ") +
          "]",
      )
      .replace(
        /^CHECK \(\(\((\((revision|version) >= \(1\)::numeric\) AND \(\2 <= \('9007199254740991'::bigint\)::numeric\))\) AND /,
        "CHECK (($1 AND ",
      );
    add({ ...row, definition });
  }
  // Standalone partial and expression indexes do not have pg_constraint rows.
  const uniqueIndexes =
    await db.query(`SELECT c.relname,i.indisvalid,i.indisready,i.indislive,pg_get_indexdef(c.oid) AS definition
 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
 WHERE i.indisunique AND c.relnamespace='public'::regnamespace ORDER BY c.relname`);
  assert.ok(uniqueIndexes.rows.some((r) => r.relname === "finance_grant_key"));
  assert.ok(uniqueIndexes.rows.every((r) => r.indisvalid && r.indisready && r.indislive));
  add(uniqueIndexes.rows);
  const guards = (
    await db.query(`SELECT c.relname,t.tgname,t.tgenabled,pg_get_triggerdef(t.oid),pg_get_functiondef(t.tgfoid)
 FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid WHERE NOT t.tgisinternal AND c.relnamespace='public'::regnamespace
 ORDER BY c.relname,t.tgname`)
  ).rows;
  assert.ok(guards.some((r) => r.tgname === "finance_complete" && r.tgenabled === "O"));
  add(guards);
  return hash.digest("hex");
}

export async function verifyFinanceRestore(
  db: pg.Client,
  replay: Replay,
  p: Payload,
  afterBackup: () => Promise<unknown>,
): Promise<void> {
  const { sourceURL, runID } = await assertRestoreRunner();
  const name = process.env.HUA_FINANCE_RESTORE_DB!;
  assert.match(name, /^hua_crm_test_[a-f0-9]{32}$/);
  assert.equal(runID, process.env.HUA_FINANCE_STORAGE_RUN_ID);
  assert.equal(
    process.env.HUA_FINANCE_PURPOSE,
    "recovery" in replay ? "finance-outflow-acceptance" : "finance-restore",
  );
  const targetURL = new URL("/" + name, sourceURL).toString();
  const root = resolve(".local/crm-access-restore-" + runID);
  const input = { root, sourceURL, targetURL, runID };
  await mkdir(root, { mode: 0o700 });
  await mkdir(join(root, "source-media"), { mode: 0o700 });
  const bytes = await sharp({ create: { width: 2, height: 2, channels: 3, background: "#246" } })
    .webp()
    .toBuffer();
  const filename = randomUUID() + ".webp";
  await writeFile(join(root, "source-media", filename), bytes, { mode: 0o600, flag: "wx" });
  await db.query(
    "INSERT INTO content_media(filename,alt,rights,size) VALUES($1,'Fictional reference','Test',$2)",
    [filename, bytes.length],
  );
  const { downgrade } = await import("./finance-storage-fixture");
  const sourceOID = (await db.query("SELECT oid FROM pg_database WHERE datname=current_database()"))
    .rows[0].oid;
  const cutoff = Number((await db.query("SELECT max(id) id FROM finance_events")).rows[0].id);
  assert.ok(cutoff > 0);
  const seal = await inventorySeal(db, p.secret, cutoff);
  await db.query("BEGIN");
  try {
    await assert.rejects(downgrade(db), /Preserve finance history/);
  } finally {
    await db.query("ROLLBACK");
  }
  assert.equal(await inventorySeal(db, p.secret, cutoff), seal);
  // Simulate a missing standalone unique index only inside the disposable source transaction.
  await db.query("BEGIN");
  try {
    await db.query("DROP INDEX public.finance_move_successor");
    assert.notEqual(
      await inventorySeal(db, p.secret, cutoff),
      seal,
      "Missing unique index unnoticed",
    );
  } finally {
    await db.query("ROLLBACK");
  }
  assert.equal(await inventorySeal(db, p.secret, cutoff), seal);
  const proof = await captureCrmAccessRestore(input);
  assert.equal(await inventorySeal(db, p.secret, cutoff), seal);
  // Only the fictional source sees this late bank record. The backup must remain locked.
  await afterBackup();
  assert.equal(
    (await db.query("SELECT id FROM finance_events WHERE id>$1", [cutoff])).rowCount,
    "recovery" in replay ? 2 : 1,
  );
  const liveSeal = await inventorySeal(db, p.secret, cutoff);
  assert.notEqual(liveSeal, seal);
  const probe = new pg.Client({ connectionString: targetURL });
  await probe.connect();
  let targetOID: number;
  try {
    targetOID = Number(
      (await probe.query("SELECT oid FROM pg_database WHERE datname=current_database()")).rows[0]
        .oid,
    );
    assert.notEqual(sourceOID, targetOID);
    await probe.query("CREATE TABLE f19_probe AS SELECT 1 AS sentinel");
    const occupied = await databaseFingerprints(probe);
    await assert.rejects(restoreCrmAccess(input, proof), /Restore target not empty/);
    assert.deepEqual(await databaseFingerprints(probe), occupied);
    await probe.query("DROP TABLE f19_probe");
  } finally {
    await probe.end();
  }
  await restoreCrmAccess(input, proof);
  await assert.rejects(restoreCrmAccess(input, proof), /Restore proof rejected/);
  assert.deepEqual(await readFile(join(root, "restored-media", filename)), bytes);
  // Only the isolated delivery read path is bound. No finance owner or unlock is provisioned.
  const matching = await db.query(
    `SELECT oid FROM pg_database WHERE datname=$1 AND oid=$2
 AND shobj_description(oid,'pg_database')=$3`,
    [name, targetOID, "hua-crm-restore:" + runID],
  );
  assert.equal(matching.rowCount, 1);
  await db.query(`ALTER DATABASE "${name}" SET default_transaction_read_only TO on`);
  await db.query(`ALTER DATABASE "${name}" SET hua.delivery_owner TO '${runID}'`);
  assert.equal(
    (await db.query("SELECT oid FROM pg_database WHERE datname=current_database()")).rows[0].oid,
    sourceOID,
  );
  // The independent copy never observes later bank events. Bind the source
  // review to its backup instead of trusting an unverified list on stdin.
  const data: Manifest = { ...replay, cutoff, seal, targetOID, sourceOID, keyVersion: 1 };
  const check: RestoreCheck = { ...data, signature: manifestSignature(data, p.secret) };
  execFileSync(
    process.execPath,
    [
      "--import",
      "./tests/helpers/customer-acceptance-transport.mjs",
      "--import",
      "tsx",
      "tests/helpers/finance-restored-read.ts",
    ],
    {
      env: { ...process.env, DATABASE_URL: targetURL },
      input: JSON.stringify(check),
      stdio: ["pipe", "inherit", "inherit"],
      timeout: 120000,
    },
  );
  assert.equal(await inventorySeal(db, p.secret, cutoff), liveSeal);
  console.log(
    "PASS FIN10 nonempty target preserved, one-use proof, media, protected down and unchanged source",
  );
}
