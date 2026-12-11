import assert from "node:assert/strict";
import { mock } from "node:test";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { quoteCommandFixture } from "./quote-command-fixture";
import { approveSingleUnknownLifecycle } from "./quote-lifecycle-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteLifecyclePriceExpiry(p: Payload, db: pg.Client) {
  const f = await quoteCommandFixture(p);
  await f.retirePrice(f.price);
  const price = await f.createPrice({ validUntil: f.at(3 / 60) });
  const body = structuredClone(f.intent);
  body.quote.lines[0].priceID = price.id;
  body.quote.lines[0].serviceWindow.startsAt = f.at(1 / 60);
  body.quote.lines[0].serviceWindow.endsAt = f.at(2 / 60);
  const x = await approveSingleUnknownLifecycle(p, f, body);
  const send = await x.send();
  const before = await databaseFingerprints(db);
  mock.timers.enable({ apis: ["Date"], now: Date.now() + 240000 });
  try {
    assert.ok(Date.parse(x.quote.expiresAt) > Date.now());
    const row = await p.findByID({ collection: "catalog-price-versions", id: price.id, depth: 0 });
    assert.equal(row.state, "effective");
    assert.ok(Date.parse(row.validUntil!) < Date.now());
    await assert.rejects(() => quoteV3Action(p, f.actor, send), { status: 409 });
    assert.deepEqual(await databaseFingerprints(db), before);
    assert.deepEqual(validateQuoteV3Stored(await x.row()), x.quote);
  } finally {
    mock.timers.reset();
  }
  console.log(
    "PASS B09 original effective price naturally expires while quote stays valid: send409, zero rows, frozen contract unchanged",
  );
}
