import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { executeSQL } from "../../src/server/db-types";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { quoteDecisionFixture } from "./quote-decision-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteLifecycleProof(p: Payload, db: pg.Client) {
  const fake = await quoteDecisionFixture(p, false);
  await quoteV3Transaction(p, async (req) => {
    await executeSQL(
      p,
      (await req.transactionID)!,
      sql`SELECT set_config('hua.quote_v3_write','on',true)`,
    );
    await p.db.updateOne({
      collection: "service-quotes",
      id: fake.quote.id,
      req,
      data: {
        reviewStatus: "approved",
        reviewedBy: fake.f.manager.id,
        reviewedAt: new Date().toISOString(),
        reviewReason: null,
      },
    });
  });
  const missing = await databaseFingerprints(db);
  await assert.rejects(
    async () => quoteV3Action(p, fake.f.actor, { ...(await fake.command()), action: "send" }),
    { status: 503 },
  );
  assert.deepEqual(await databaseFingerprints(db), missing);
  assert.equal(
    (
      await db.query(
        "SELECT count(*)::int n FROM service_quote_v3_review_proofs WHERE quote_id=$1",
        [fake.quote.id],
      )
    ).rows[0].n,
    0,
  );
  console.log(
    "PASS B09 plausible approved metadata with no actual signed proof cannot send503, zero rows",
  );
  for (const sentFirst of [false, true]) {
    const x = await quoteLifecycleFixture(p);
    const body = await x.send();
    const saved = sentFirst ? await quoteV3Action(p, x.f.actor, body) : undefined;
    const proof = (
      await db.query("SELECT id,record FROM service_quote_v3_review_proofs WHERE quote_id=$1", [
        x.quote.id,
      ])
    ).rows[0];
    const corrupt = { ...proof.record, reason: "ATTACK_PRIVATE_REVIEW_REASON" };
    const update = (record: unknown) =>
      db.query("UPDATE service_quote_v3_review_proofs SET record=$2 WHERE id=$1", [
        proof.id,
        record,
      ]);
    await assert.rejects(() => update(corrupt), { code: "23514" });
    await db.query(
      "ALTER TABLE service_quote_v3_review_proofs DISABLE TRIGGER quote_v3_evidence_history",
    );
    try {
      await update(corrupt);
      const before = await databaseFingerprints(db);
      await assert.rejects(
        () => quoteV3Action(p, x.f.actor, body),
        (error: unknown) => {
          assert.equal((error as { status: number }).status, 503);
          assert.doesNotMatch(String(error), /PRIVATE|cost|成本/);
          return true;
        },
      );
      assert.deepEqual(await databaseFingerprints(db), before);
    } finally {
      await update(proof.record);
      await db.query(
        "ALTER TABLE service_quote_v3_review_proofs ENABLE TRIGGER quote_v3_evidence_history",
      );
    }
    const restored = await quoteV3Action(p, x.f.actor, body);
    if (saved) assert.deepEqual(restored, { ...saved, duplicate: true });
    if (sentFirst) {
      const receipt = (
        await db.query("SELECT * FROM service_quote_v3_receipts WHERE operation_key=$1", [
          body.operationKey,
        ])
      ).rows[0];
      const event = (await db.query("SELECT * FROM service_events WHERE id=$1", [restored.eventID]))
        .rows[0];
      const r = receipt.record;
      const expected = createHmac("sha256", p.secret)
        .update(
          JSON.stringify([
            "quote-v3-receipt-result",
            receipt.service_case_id,
            receipt.quote_id,
            receipt.event_id,
            receipt.staff_id,
            null,
            receipt.operation_key,
            "quote-v3",
            "staff",
            x.f.operator.id,
            "send",
            r.inputDigest,
            r.epoch,
            [restored.case, restored.quote, restored.quoteRevision, restored.eventID, null],
            x.quote.contractFingerprint,
            [
              x.saved.case,
              event.dedupe,
              "send",
              x.f.operator.id,
              null,
              null,
              "quote-v3",
              x.quote.id,
              x.quote.revision,
              x.quote.contractFingerprint,
              "sent",
            ],
            [event.created_at.toISOString(), event.updated_at.toISOString()],
          ]),
        )
        .digest("hex");
      assert.equal(
        r.resultDigest,
        expected,
        "independent new-send canonical result/time signature",
      );
    }
  }
  const x = await quoteLifecycleFixture(p);
  const body = await x.send();
  const saved = await quoteV3Action(p, x.f.actor, body);
  const cost = (
    await db.query(
      "SELECT id,snapshot FROM service_quote_cost_snapshots WHERE quote_id=$1 AND cost_version_id IS NOT NULL",
      [x.quote.id],
    )
  ).rows[0];
  const corrupt = {
    ...cost.snapshot,
    unitCostMinor: cost.snapshot.unitCostMinor + 1,
    lineCostMinor: (cost.snapshot.unitCostMinor + 1) * x.quote.lines[1].quantity,
  };
  const update = (snapshot: unknown) =>
    db.query("UPDATE service_quote_cost_snapshots SET snapshot=$2 WHERE id=$1", [
      cost.id,
      snapshot,
    ]);
  await assert.rejects(() => update(corrupt), { code: "23514" });
  await db.query("ALTER TABLE service_quote_cost_snapshots DISABLE TRIGGER quote_v3_cost_history");
  try {
    await update(corrupt);
    const before = await databaseFingerprints(db);
    await assert.rejects(() => quoteV3Action(p, x.f.actor, body), { status: 503 });
    assert.deepEqual(await databaseFingerprints(db), before);
  } finally {
    await update(cost.snapshot);
    await db.query("ALTER TABLE service_quote_cost_snapshots ENABLE TRIGGER quote_v3_cost_history");
  }
  assert.deepEqual(await quoteV3Action(p, x.f.actor, body), { ...saved, duplicate: true });
  console.log(
    "PASS B09 exact private approval and cost tampering close fresh send/original recovery503; actual SQL protection, canonical HMAC and fixture restoration verified",
  );
}
