import assert from "node:assert/strict";
import type pg from "pg";
import { databaseFingerprints } from "./database-fingerprints";
type DB = Pick<pg.Pool, "query">;
type MigrationRow = { id: number; [column: string]: unknown };
export async function migrationRows(db: DB) {
  return (await db.query<MigrationRow>("SELECT * FROM payload_migrations ORDER BY id")).rows;
}
export async function originalMigrationsUnchanged(db: DB, before: MigrationRow[]) {
  const rows = (
    await db.query<MigrationRow>(
      "SELECT * FROM payload_migrations WHERE id=ANY($1::int[]) ORDER BY id",
      [before.map((r) => r.id)],
    )
  ).rows;
  assert.deepEqual(rows, before);
}
export async function sameDatabaseState(db: DB) {
  const logical = await databaseFingerprints(db);
  const quoted = (name: string) => '"' + name.replaceAll('"', '""') + '"';
  const versions = [];
  for (const table of logical) {
    const r = await db.query(
      "SELECT md5(coalesce(string_agg(ctid::text||':'||xmin::text,',' ORDER BY ctid),'')) AS version FROM " +
        quoted(table.table),
    );
    versions.push({ table: table.table, version: r.rows[0].version });
  }
  const names = await db.query<{
    schemaname: string;
    sequencename: string;
    [column: string]: unknown;
  }>("SELECT * FROM pg_sequences WHERE schemaname='public' ORDER BY sequencename");
  const sequences = [];
  for (const info of names.rows) {
    const value = (
      await db.query(
        "SELECT last_value::text AS value,is_called FROM " +
          quoted(info.schemaname) +
          "." +
          quoted(info.sequencename),
      )
    ).rows[0];
    sequences.push({ ...info, ...value });
  }
  return { logical, versions, sequences };
}
