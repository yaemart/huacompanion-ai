import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { relationID } from "../../src/cms/access";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";

export async function quoteLifecycleChecks(p: Payload, db: pg.Client) {
  const failures: unknown[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log("PASS B09", name);
    } catch (error) {
      console.error("FAIL B09", name, error);
      failures.push(error);
    }
  }
  await check(
    "valid approved complex send supersedes history and resets pointers atomically",
    async () => {
      const x = await quoteLifecycleFixture(p);
      const before = (await x.row())!;
      const c = await p.findByID({ collection: "service-cases", id: x.saved.case, depth: 0 });
      const old = await p.findByID({
        collection: "service-quotes",
        id: x.f.own.quote.id,
        depth: 0,
      });
      const body = await x.send();
      const replies = await Promise.all([
        quoteV3Action(p, x.f.actor, body),
        quoteV3Action(p, x.f.actor, structuredClone(body)),
      ]);
      const sent = replies.find((r) => !r.duplicate);
      assert.ok(sent);
      assert.deepEqual(
        replies.find((r) => r.duplicate),
        { ...sent, duplicate: true },
      );
      assert.deepEqual(Object.keys(sent).sort(), ["case", "eventID", "quote", "quoteRevision"]);
      const after = (await x.row())!;
      assert.equal(after.status, "sent");
      assert.equal(after.reviewStatus, "approved");
      assert.equal(after.reviewedAt, before.reviewedAt);
      assert.deepEqual(validateQuoteV3Stored(after), x.quote);
      assert.ok(after.updatedAt > before.updatedAt);
      assert.equal(after.sentAt, after.updatedAt);
      const previous = await p.findByID({ collection: "service-quotes", id: old.id, depth: 0 });
      assert.equal(previous.status, "superseded");
      assert.deepEqual({ ...previous, status: old.status, updatedAt: old.updatedAt }, old);
      const current = await p.findByID({ collection: "service-cases", id: c.id, depth: 0 });
      assert.equal(current.revision, c.revision + 1);
      assert.equal(current.stage, "awaiting-confirmation");
      assert.equal(relationID(current.latestQuote), x.quote.id);
      assert.equal(current.acceptedQuote, null);
      assert.equal(current.resourceConfirmed, false);
      assert.equal(current.scheduledAt, null);
      assert.equal(current.provider, null);
      assert.equal(current.publicArrangement, "");
      assert.equal(current.internalArrangement, "");
      const event = (await db.query("SELECT * FROM service_events WHERE id=$1", [sent.eventID]))
        .rows[0];
      assert.equal(event.reason, null);
      assert.deepEqual(event.detail, {
        protocol: "quote-v3",
        quote: x.quote.id,
        quoteRevision: x.quote.revision,
        contractFingerprint: x.quote.contractFingerprint,
        code: "sent",
      });
      assert.equal(event.created_at.toISOString(), after.sentAt);
      const notices = (
        await db.query("SELECT * FROM workflow_events WHERE service_case_id=$1", [c.id])
      ).rows;
      assert.equal(notices.length, 1);
      assert.equal(notices[0].key, `business:${sent.eventID}`);
      assert.equal(notices[0].type, "quote-sent");
      assert.equal(JSON.stringify({ sent, event, notices }).includes("PRIVATE"), false);
    },
  );
  await check("explicit draft withdrawal preserves contract and approval history", async () => {
    const x = await quoteLifecycleFixture(p, false);
    const before = (await x.row())!;
    const c = await p.findByID({ collection: "service-cases", id: x.saved.case, depth: 0 });
    const body = await x.withdraw();
    const saved = await quoteV3Action(p, x.f.actor, body);
    const after = (await x.row())!;
    assert.equal(after.status, "withdrawn");
    assert.equal(after.reviewedAt, before.reviewedAt);
    assert.deepEqual(validateQuoteV3Stored(after), x.quote);
    const current = await p.findByID({ collection: "service-cases", id: c.id, depth: 0 });
    assert.equal(current.revision, c.revision + 1);
    assert.equal(current.stage, c.stage);
    assert.equal(relationID(current.latestQuote), relationID(c.latestQuote));
    assert.deepEqual(await quoteV3Action(p, x.f.actor, body), { ...saved, duplicate: true });
  });
  await check(
    "restricted stage explicitly withdraws sent history and returns nullable anchors",
    async () => {
      const x = await quoteLifecycleFixture(p, false);
      const before = (await x.row())!;
      const old = await p.findByID({
        collection: "service-quotes",
        id: x.f.own.quote.id,
        depth: 0,
      });
      const body = await x.stage();
      const saved = await quoteV3Action(p, x.f.actor, body);
      assert.equal(saved.quote, null);
      assert.equal(saved.quoteRevision, null);
      const current = await p.findByID({ collection: "service-cases", id: body.caseID, depth: 0 });
      assert.equal(current.stage, "paused");
      assert.equal(current.revision, body.expectedCaseRevision + 1);
      assert.equal(relationID(current.latestQuote), old.id);
      const withdrawn = await p.findByID({ collection: "service-quotes", id: old.id, depth: 0 });
      assert.equal(withdrawn.status, "withdrawn");
      assert.equal(withdrawn.sentAt, old.sentAt);
      assert.deepEqual({ ...withdrawn, status: old.status, updatedAt: old.updatedAt }, old);
      assert.deepEqual(await x.row(), before);
      assert.deepEqual(await quoteV3Action(p, x.f.actor, body), { ...saved, duplicate: true });
    },
  );
  if (failures.length) throw new AggregateError(failures, "B09 lifecycle checks failed");
}
