import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import type pg from "pg";
import type { ServiceQuote } from "../../payload-types";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { executeSQL } from "../../src/server/db-types";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { databaseFingerprints } from "./database-fingerprints";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";

export async function quoteLifecycleHistory(p: Payload, db: pg.Client) {
  const failures: unknown[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log("PASS B09 history", name);
    } catch (error) {
      console.error("FAIL B09 history", name, error);
      failures.push(error);
    }
  }
  const metadata = (quote: number, data: Partial<ServiceQuote>) =>
    quoteV3Transaction(p, async (req) => {
      await executeSQL(
        p,
        (await req.transactionID)!,
        sql`SELECT set_config('hua.quote_v3_write','on',true)`,
      );
      await p.db.updateOne({ collection: "service-quotes", id: quote, data, req });
    });
  await check(
    "new format3 replaces already-sent format3 without rewriting either contract",
    async () => {
      const x = await quoteLifecycleFixture(p, false);
      const firstBody = await x.send();
      const first = await quoteV3Action(p, x.f.actor, firstBody);
      const old = (await x.row())!;
      const body = structuredClone(x.body);
      body.operationKey = randomUUID();
      body.expectedCaseRevision = (
        await p.findByID({ collection: "service-cases", id: x.saved.case })
      ).revision;
      body.quote.title = "Explicit replacement contract";
      const saved = await quoteV3Action(p, x.f.actor, body);
      assert.ok(saved.quote);
      const row = () =>
        p.db.findOne<ServiceQuote>({
          collection: "service-quotes",
          where: { id: { equals: saved.quote } },
        });
      const quote = validateQuoteV3Stored(await row());
      await quoteV3Action(p, x.f.actor, {
        ...(await x.command()),
        quote: quote.id,
        expectedQuoteUpdatedAt: (await row())!.updatedAt,
      });
      await quoteV3Action(p, x.manager, {
        ...(await x.decision()),
        quote: quote.id,
        expectedQuoteUpdatedAt: (await row())!.updatedAt,
        confirmations: {
          responsibility: [quote.lines[0].lineId],
          priceAdjustment: [],
          collection: [],
          unknownCost: [quote.lines[0].lineId],
        },
      });
      const replacement = {
        ...(await x.send()),
        quote: quote.id,
        expectedQuoteUpdatedAt: (await row())!.updatedAt,
      };
      await quoteV3Action(p, x.f.actor, replacement);
      const previous = (await x.row())!;
      assert.equal(previous.status, "superseded");
      assert.equal(previous.sentAt, old.sentAt);
      assert.deepEqual(validateQuoteV3Stored(previous), x.quote);
      assert.equal((await row())!.status, "sent");
      assert.deepEqual(validateQuoteV3Stored(await row()), quote);
      assert.deepEqual(await quoteV3Action(p, x.f.actor, firstBody), { ...first, duplicate: true });
    },
  );
  for (const originalKey of [true, false])
    await check(
      originalKey
        ? "regressed sent metadata makes matched original result unavailable503"
        : "immutable send history blocks another fresh send after metadata rewind",
      async () => {
        const x = await quoteLifecycleFixture(p, false);
        const body = await x.send();
        await quoteV3Action(p, x.f.actor, body);
        const sent = (await x.row())!;
        await metadata(x.quote.id, { status: "draft", sentAt: null });
        const before = await databaseFingerprints(db);
        try {
          const replay = originalKey ? body : await x.send();
          await assert.rejects(() => quoteV3Action(p, x.f.actor, replay), {
            status: 503,
          });
          assert.deepEqual(await databaseFingerprints(db), before);
        } finally {
          await metadata(x.quote.id, { status: sent.status, sentAt: sent.sentAt });
        }
      },
    );
  await check("changed actual sentAt cannot replay the signed send result", async () => {
    const x = await quoteLifecycleFixture(p, false);
    const body = await x.send();
    const saved = await quoteV3Action(p, x.f.actor, body);
    const sent = (await x.row())!;
    await metadata(x.quote.id, { sentAt: new Date(Date.parse(sent.sentAt!) + 1000).toISOString() });
    const before = await databaseFingerprints(db);
    try {
      await assert.rejects(() => quoteV3Action(p, x.f.actor, body), { status: 503 });
      assert.deepEqual(await databaseFingerprints(db), before);
    } finally {
      await metadata(x.quote.id, { sentAt: sent.sentAt });
    }
    assert.deepEqual(await quoteV3Action(p, x.f.actor, body), { ...saved, duplicate: true });
  });
  await check(
    "send event timestamps are signed even when poisoned sentAt still matches",
    async () => {
      const x = await quoteLifecycleFixture(p, false);
      const body = await x.send();
      const saved = await quoteV3Action(p, x.f.actor, body);
      const sent = (await x.row())!;
      const event = (await db.query("SELECT * FROM service_events WHERE id=$1", [saved.eventID]))
        .rows[0];
      const changed = new Date(Date.parse(sent.sentAt!) + 1000).toISOString();
      const update = (created: unknown, updated: unknown) =>
        db.query("UPDATE service_events SET created_at=$2,updated_at=$3 WHERE id=$1", [
          saved.eventID,
          created,
          updated,
        ]);
      await assert.rejects(() => update(changed, changed), { code: "23514" });
      // Only this runner-owned fictional database; normal SQL protection was proved first.
      await db.query("ALTER TABLE service_events DISABLE TRIGGER quote_v3_evidence_event");
      try {
        await update(changed, changed);
        await metadata(x.quote.id, { sentAt: changed });
        const before = await databaseFingerprints(db);
        await assert.rejects(() => quoteV3Action(p, x.f.actor, body), { status: 503 });
        assert.deepEqual(await databaseFingerprints(db), before);
      } finally {
        await metadata(x.quote.id, { sentAt: sent.sentAt });
        await update(event.created_at, event.updated_at);
        await db.query("ALTER TABLE service_events ENABLE TRIGGER quote_v3_evidence_event");
      }
      assert.deepEqual(await quoteV3Action(p, x.f.actor, body), { ...saved, duplicate: true });
    },
  );
  if (failures.length) throw new AggregateError(failures, "B09 history checks failed");
}
