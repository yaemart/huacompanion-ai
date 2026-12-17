import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { quoteCommandFixture } from "./quote-command-fixture";
import { confirmFixture } from "./customer-confirm-fixture";
import { confirmQuote } from "../../src/server/business/service";

import { verifyDeliveryUpgrade } from "./delivery-storage-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { previewDeliveryUpgrade } from "../../src/server/delivery/upgrade-preview";

export async function acceptancePreview(
  p: Payload,
  db: pg.Client,
  f: Awaited<ReturnType<typeof quoteCommandFixture>>,
) {
  const { admin, actors, operator } = f;
  const actor = actors.get(admin.id)!;
  const legacy = await confirmFixture(p, admin);
  const same = await confirmFixture(p, admin);
  for (const old of [legacy, same]) await confirmQuote(p, old.customer.identity, old.input);
  await verifyDeliveryUpgrade(db);
  const before = await databaseFingerprints(db);
  const page = await previewDeliveryUpgrade(p, actor, 1);
  assert.ok(page.next);
  const next = JSON.parse(JSON.stringify(page.next));
  const second = await previewDeliveryUpgrade(p, actor, 1, next);
  assert.deepEqual(await previewDeliveryUpgrade(p, actor, 1, next), second);
  await assert.rejects(previewDeliveryUpgrade(p, actor, 1, { ...next, after: next.after + 1 }), {
    status: 400,
  });
  await assert.rejects(previewDeliveryUpgrade(p, actors.get(operator.id)!, 1, next), {
    status: 400,
  });
  const rows = [...page.rows, ...second.rows];
  let cursor = second.next;
  while (cursor) {
    const result = await previewDeliveryUpgrade(p, actor, 1, cursor);
    rows.push(...result.rows);
    cursor = result.next;
  }
  const full = await previewDeliveryUpgrade(p, actor, 50);
  assert.deepEqual(rows, full.rows);
  assert.deepEqual(full.counts, { eligible: 1, review: 2, rejected: 0, itemized: 0 });
  assert.deepEqual(
    rows.map((r) => r.caseID),
    [f.own.c.id, legacy.c.id, same.c.id],
  );
  assert.deepEqual(
    rows.map((r) => r.state),
    ["eligible", "review", "review"],
  );
  assert.equal(rows[0].lines.length, 3);
  assert.equal(rows[1].lines[0].lineId, null);
  assert.notEqual(rows[1].lines[0].digest, rows[2].lines[0].digest);
  assert.doesNotMatch(JSON.stringify(rows), /PRIVATE|Public help|internalCost|signature|basisRef/);
  assert.deepEqual(await databaseFingerprints(db), before);

  // Invalidate only the review event covered by the approval signature. Confirmation stays intact.
  const originalFind = p.db.findOne.bind(p.db);
  let damaged = false;
  p.db.findOne = (async (args: Parameters<typeof originalFind>[0]) => {
    const row = await originalFind(args);
    if (args.collection === "service-events" && row && "action" in row && row.action === "review") {
      damaged = true;
      return { ...row, dedupe: randomUUID() };
    }
    return row;
  }) as typeof originalFind;
  try {
    const invalid = await previewDeliveryUpgrade(p, actor, 50);
    assert.deepEqual(invalid.counts, { eligible: 0, review: 2, rejected: 1, itemized: 0 });
    assert.ok(damaged);
    assert.equal(invalid.rows[0].state, "rejected");
    assert.deepEqual(invalid.rows.slice(1), rows.slice(1));
    assert.deepEqual(await databaseFingerprints(db), before);
  } finally {
    p.db.findOne = originalFind;
  }
  const extra = await confirmFixture(p, admin);
  const stable = randomUUID();
  const duplicate = randomUUID();
  await db.query("UPDATE service_quotes SET line_format=2,lines=$1 WHERE id=$2", [
    JSON.stringify(
      [stable, "PRIVATE", duplicate, duplicate].map((lineId) => ({
        label: "Legacy",
        quantity: 1,
        unitMinor: 2500,
        lineId,
      })),
    ),
    extra.quote.id,
  ]);
  await confirmQuote(p, extra.customer.identity, extra.input);
  assert.deepEqual(
    await previewDeliveryUpgrade(p, actor, 50, next).then((r) => r.rows),
    rows.slice(page.rows.length),
  );
  const broken = f.neighbor.c.id;
  await db.query("UPDATE service_cases SET accepted_quote_id=$1 WHERE id=$2", [
    rows[0].quoteID,
    broken,
  ]);
  try {
    const baseline = await databaseFingerprints(db);
    const preview = await previewDeliveryUpgrade(p, actor, 50);
    assert.deepEqual(preview.counts, { eligible: 1, review: 3, rejected: 1, itemized: 0 });
    assert.equal(preview.rows.find((r) => r.caseID === broken)?.quoteID, null);
    const candidate = preview.rows.find((r) => r.caseID === extra.c.id)!;
    assert.equal(candidate.state, "review");
    assert.deepEqual(
      candidate.lines.map((l) => l.lineId),
      [stable, null, null, null],
    );
    const scoped = await previewDeliveryUpgrade(p, f.actor, 50);
    assert.deepEqual(scoped.rows, [rows[0]]);
    assert.deepEqual(await databaseFingerprints(db), baseline);
  } finally {
    await db.query("UPDATE service_cases SET accepted_quote_id=NULL WHERE id=$1", [broken]);
  }
  console.log(
    "PASS DLV09 upgraded signed quote, ID-less lookalikes never combined, exact resume, scoped checkpoint, zero writes",
  );
}
