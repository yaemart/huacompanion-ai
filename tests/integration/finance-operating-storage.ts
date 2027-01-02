import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Payload } from "payload";
import { financePreflight } from "../helpers/finance-preflight.mjs";
import type { Entry } from "../../src/server/operating/store";

await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-operating-storage");

function databaseFailure(code: string, message?: string) {
  return (error: unknown) => {
    assert.ok(error instanceof Error && error.cause instanceof Error);
    assert.ok("code" in error.cause);
    assert.equal(error.cause.code, code);
    if (message) assert.equal(error.cause.message, message);
    return true;
  };
}

async function upgradeTwice(p: Payload, db: pg.Client) {
  const { financeStorage } = await import("../../src/server/finance/storage");
  const { upgradeOperating, previewOperatingUpgrade } =
    await import("../../src/server/operating/upgrade");
  const { withOperatingTx, appendOperating } = await import("../../src/server/operating/store");
  const { sql } = await import("@payloadcms/db-postgres");
  const migrate = () => financeStorage(p, false, upgradeOperating);
  const receipts = async () =>
    (
      await db.query(
        "SELECT id,input_digest,fact_digest,signature FROM finance_receipts ORDER BY id",
      )
    ).rows;

  assert.deepEqual(await receipts(), []);
  const undo = new Error("rollback empty rehearsal");
  await assert.rejects(
    financeStorage(p, false, async (tx) => {
      await upgradeOperating(tx);
      await upgradeOperating(tx);
      const result = await tx.query(sql`SELECT count(*)::int AS n FROM operating.events`);
      assert.equal(result.rows[0].n, 0);
      throw undo;
    }),
    undo,
  );
  assert.equal((await db.query("SELECT to_regnamespace('operating') AS name")).rows[0].name, null);
  console.log("PASS upgradeTwice empty ledger and transactional rollback");

  const { refundHistory } = await import("../helpers/finance-outflow-read");
  const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
  const a = await allocationFixture(p, db);
  const allocation = await a.command(await a.pay(100), a.part(0, 0, 100));
  await a.send(allocation);
  const history = await refundHistory(p, a, allocation);
  await history.approve();
  const { caseID, boss, x } = a.f;
  await allocationFixture(p, db, false, x.f.team);
  const ctx = { p, user: boss };
  const row = (
    await db.query(
      "SELECT event_id, action, revision FROM finance_outflows WHERE case_id=$1 ORDER BY event_id LIMIT 1",
      [caseID],
    )
  ).rows[0];
  assert.ok(row);
  const other = await allocationFixture(p, db);
  const original = await receipts();
  assert.ok(original.length);
  await migrate();
  await migrate();
  assert.deepEqual(await receipts(), original);
  assert.equal((await db.query("SELECT finance_ledger_version() AS v")).rows[0].v, 2);
  const snapshot = async () =>
    (
      await db.query(
        "SELECT (SELECT count(*)::int FROM operating.events) e,(SELECT count(*)::int FROM operating.receipts) r,(SELECT count(*)::int FROM operating.audit) a",
      )
    ).rows[0];
  const first = await previewOperatingUpgrade(ctx, 1);
  assert.ok(first.next);
  const second = await previewOperatingUpgrade(ctx, 1, first.next);
  assert.deepEqual(await previewOperatingUpgrade(ctx, 1, first.next), second);
  assert.ok(second.rows.length);
  assert.ok(second.rows[0].caseID > first.rows[0].caseID);
  assert.ok(first.rows[0].gaps.includes("missing-cost"));
  await assert.rejects(
    previewOperatingUpgrade(ctx, 1, { ...first.next, through: first.next.through + 1 }),
  );
  assert.deepEqual(await snapshot(), { e: 0, r: 0, a: 0 });
  console.log(
    "PASS upgradeTwice populated P3b, immutable old receipts and bounded read-only resume",
  );

  const entry: Entry = {
    operationKey: randomUUID(),
    source: {
      sourceType: "finance-outflow",
      event: row.event_id,
      purpose: row.action,
      version: row.revision,
    },
    anchor: { kind: "case", caseID },
    cut: {
      asOf: new Date().toISOString(),
      upperBounds: { "finance-outflow": row.event_id },
      rulesDigest: "a".repeat(64),
    },
  };
  const append = (input: Entry) => withOperatingTx(ctx, (tx) => appendOperating(tx, input));
  await assert.rejects(
    withOperatingTx({ ...ctx, readOnly: true }, (tx) => appendOperating(tx, entry)),
  );
  await assert.rejects(withOperatingTx({ p, user: a.f.actor }, async () => true));

  await assert.rejects(previewOperatingUpgrade({ p, user: other.f.boss }, 1, first.next), {
    status: 400,
  });
  await assert.rejects(
    withOperatingTx({ p, user: other.f.boss }, (tx) => appendOperating(tx, entry)),
  );
  await assert.rejects(append({ ...entry, anchor: { kind: "case", caseID: other.f.caseID } }));
  await assert.rejects(
    append({ ...entry, cut: { ...entry.cut, upperBounds: { "finance-outflow": 0 } } }),
  );
  for (const bad of [
    { ...entry, source: { ...entry.source, purpose: "invented" } },
    { ...entry, source: { ...entry.source, version: row.revision + 1 } },
    { ...entry, cut: { ...entry.cut, asOf: "2000-01-01T00:00:00.000Z" } },
  ]) {
    await assert.rejects(append(bad), databaseFailure("23503", "Operating source mismatch"));
  }
  await db.query("ALTER TABLE operating.audit DISABLE TRIGGER operating_append");
  try {
    await assert.rejects(migrate(), { status: 503 });
    await assert.rejects(append(entry), { status: 503 });
  } finally {
    await db.query("ALTER TABLE operating.audit ENABLE TRIGGER operating_append");
  }
  await db.query("ALTER TABLE operating.audit ADD CONSTRAINT simulated_failure CHECK(false)");
  try {
    await assert.rejects(append(entry), databaseFailure("23514"));
  } finally {
    await db.query("ALTER TABLE operating.audit DROP CONSTRAINT simulated_failure");
  }
  assert.deepEqual(await snapshot(), { e: 0, r: 0, a: 0 });
  const signature = (
    await db.query("SELECT signature FROM finance_receipts WHERE event_id=$1", [row.event_id])
  ).rows[0].signature;
  const setSignature = async (value: string) => {
    await db.query("ALTER TABLE finance_receipts DISABLE TRIGGER finance_append");
    try {
      const result = await db.query("UPDATE finance_receipts SET signature=$1 WHERE event_id=$2", [
        value,
        row.event_id,
      ]);
      assert.equal(result.rowCount, 1);
    } finally {
      await db.query("ALTER TABLE finance_receipts ENABLE TRIGGER finance_append");
    }
  };
  const failures: string[] = [];
  const mustReject = async (
    name: string,
    operation: Promise<unknown>,
    expected: number | string,
  ) => {
    try {
      await operation;
      failures.push(name);
    } catch (error) {
      if (typeof expected === "string") databaseFailure("23503", expected)(error);
      else assert.ok(error instanceof Error && "status" in error && error.status === expected);
    }
  };
  await setSignature("0".repeat(64));
  try {
    await mustReject("bad signature on first write", append(entry), 503);
  } finally {
    await setSignature(signature);
  }
  const saved = await append(entry);
  assert.equal(saved.operationKey, entry.operationKey);
  assert.deepEqual(await append(entry), saved);
  await assert.rejects(append({ ...entry, cut: { ...entry.cut, rulesDigest: "b".repeat(64) } }), {
    status: 409,
  });
  await assert.rejects(append({ ...entry, operationKey: randomUUID() }), databaseFailure("23505"));
  // Bypass the service check to verify the DB enforces ownership itself.
  await assert.rejects(
    withOperatingTx({ p, user: other.f.boss }, (tx) =>
      tx.query(sql`
      INSERT INTO operating.events
      (team_id,actor_id,operation_key,input_digest,source_type,source_event,purpose,source_version,
       case_id,cutoff,source_upper,rules_digest)
      SELECT ${tx.teamID},${tx.actorID},${randomUUID()},input_digest,source_type,source_event,
        purpose,source_version,case_id,cutoff,source_upper,rules_digest
      FROM operating.events WHERE id=${saved.eventID}`),
    ),
    databaseFailure("23503", "Operating case mismatch"),
  );
  assert.deepEqual(await snapshot(), { e: 1, r: 1, a: 1 });
  await migrate();
  assert.deepEqual(await append(entry), saved);
  for (const table of ["events", "receipts", "audit"]) {
    await assert.rejects(db.query("DELETE FROM operating." + table));
    await assert.rejects(db.query("TRUNCATE operating." + table + " CASCADE"));
  }
  await db.query("UPDATE operating.release SET writable=false");
  try {
    await assert.rejects(append(entry));
    await withOperatingTx({ ...ctx, readOnly: true }, async (tx) => {
      const result = await tx.query(sql`SELECT count(*)::int AS n FROM operating.events`);
      assert.equal(result.rows[0].n, 1);
    });
    await migrate();
    await assert.rejects(append(entry));
  } finally {
    await db.query("UPDATE operating.release SET writable=true");
  }
  await db.query("UPDATE operating.release SET version=2");
  try {
    await assert.rejects(migrate());
    await assert.rejects(append(entry));
  } finally {
    await db.query("UPDATE operating.release SET version=1");
  }
  assert.deepEqual(await append(entry), saved);
  assert.deepEqual(await receipts(), original);
  await setSignature("0".repeat(64));
  try {
    await mustReject("bad signature on replay", append(entry), 503);
  } finally {
    await setSignature(signature);
  }
  const transfer = async (team: number) => {
    const result = await db.query(
      "UPDATE inquiries SET team_id=$1 WHERE id=(SELECT inquiry_id FROM service_cases WHERE id=$2)",
      [team, caseID],
    );
    assert.equal(result.rowCount, 1);
  };
  await transfer(other.f.x.f.team.id);
  try {
    await mustReject(
      "transferred case",
      withOperatingTx({ p, user: other.f.boss }, (tx) =>
        appendOperating(tx, { ...entry, operationKey: randomUUID() }),
      ),
      "Operating source mismatch",
    );
  } finally {
    await transfer(x.f.team.id);
  }
  await db.query(`DO $$
    DECLARE source_key text;
    BEGIN
      SELECT conname INTO STRICT source_key FROM pg_constraint
        WHERE conrelid='operating.events'::regclass AND contype='u'
          AND pg_get_constraintdef(oid) LIKE 'UNIQUE (team_id, source_type,%';
      EXECUTE format('ALTER TABLE operating.events DROP CONSTRAINT %I',source_key);
    END $$`);
  await mustReject("upgrade without source key", migrate(), 503);
  await mustReject(
    "write without source key",
    append({ ...entry, operationKey: randomUUID() }),
    503,
  );
  assert.deepEqual(failures, []);
  assert.deepEqual(await snapshot(), { e: 1, r: 1, a: 1 });
  assert.deepEqual(await receipts(), original);
  console.log("PASS transferred case, damaged signatures and missing source constraint");
  console.log("PASS operating scope, audit rollback, replay, append-only and read-only fallback");
}

const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    await upgradeTwice(p, db);
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);
