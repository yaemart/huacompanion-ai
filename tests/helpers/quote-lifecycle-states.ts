import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { relationID } from "../../src/cms/access";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteLifecycleStates(p: Payload, db: pg.Client) {
  const x = await quoteLifecycleFixture(p, false);
  const send = await x.send();
  const sent = await quoteV3Action(p, x.f.actor, send);
  const at = (await x.row())!.sentAt;
  const proof = (
    await db.query("SELECT * FROM service_quote_v3_review_proofs WHERE quote_id=$1", [x.quote.id])
  ).rows;
  const paused = await x.stage();
  const stopped = await quoteV3Action(p, x.f.actor, paused);
  assert.equal(stopped.quote, null);
  assert.equal(stopped.quoteRevision, null);
  assert.equal((await x.row())!.status, "withdrawn");
  assert.equal((await x.row())!.sentAt, at);
  assert.deepEqual(validateQuoteV3Stored(await x.row()), x.quote);
  assert.deepEqual(
    (await db.query("SELECT * FROM service_quote_v3_review_proofs WHERE quote_id=$1", [x.quote.id]))
      .rows,
    proof,
  );
  const retained = await p.findByID({ collection: "service-cases", id: x.saved.case, depth: 0 });
  assert.equal(relationID(retained.latestQuote), x.quote.id);
  assert.equal(retained.resourceConfirmed, false);
  assert.deepEqual(await quoteV3Action(p, x.f.actor, send), { ...sent, duplicate: true });
  await quoteV3Action(p, x.f.actor, await x.stage("discovery"));
  const resumed = await p.findByID({ collection: "service-cases", id: x.saved.case, depth: 0 });
  assert.equal(resumed.latestQuote, null);
  assert.equal(resumed.acceptedQuote, null);
  assert.deepEqual(await quoteV3Action(p, x.f.actor, paused), { ...stopped, duplicate: true });
  await quoteV3Action(p, x.f.actor, await x.stage("quoting"));
  await quoteV3Action(p, x.f.actor, await x.stage("cancelled"));
  const final = await databaseFingerprints(db);
  await assert.rejects(async () => quoteV3Action(p, x.f.actor, await x.stage()), { status: 409 });
  assert.deepEqual(await databaseFingerprints(db), final);
  console.log(
    "PASS B09 sent pause/withdrawal, resume/quoting/cancel, original-key stage/send history and immutable contract/proof stay consistent",
  );
  const y = await quoteLifecycleFixture(p, false);
  await quoteV3Action(p, y.f.actor, await y.stage());
  const before = await databaseFingerprints(db);
  await assert.rejects(async () => quoteV3Action(p, y.f.actor, await y.send()), { status: 409 });
  assert.deepEqual(await databaseFingerprints(db), before);
  const z = await quoteLifecycleFixture(p, false);
  const first = await z.send();
  const saved = await quoteV3Action(p, z.f.actor, first);
  const withdraw = { ...(await z.withdraw()), reason: "LIFECYCLE_PRIVATE_REASON" };
  await quoteV3Action(p, z.f.actor, withdraw);
  const c = await p.findByID({ collection: "service-cases", id: z.saved.case, depth: 0 });
  assert.equal(c.latestQuote, null);
  assert.equal(c.stage, "quoting");
  assert.equal((await z.row())!.status, "withdrawn");
  assert.deepEqual(await quoteV3Action(p, z.f.actor, first), { ...saved, duplicate: true });
  const stable = await databaseFingerprints(db);
  await assert.rejects(
    () => quoteV3Action(p, z.f.actor, { ...withdraw, reason: "Different reason" }),
    { status: 409 },
  );
  assert.deepEqual(await databaseFingerprints(db), stable);
  const events = (await db.query("SELECT * FROM service_events WHERE service_case_id=$1", [c.id]))
    .rows;
  const notices = (await db.query("SELECT * FROM workflow_events WHERE service_case_id=$1", [c.id]))
    .rows;
  assert.equal(JSON.stringify({ events, notices }).includes("LIFECYCLE_PRIVATE_REASON"), false);
  assert.ok(events.every((event) => event.reason === null));
  console.log(
    "PASS B09 paused draft cannot send; explicit sent withdrawal clears latest and binds reason without ordinary-event plaintext",
  );
}
