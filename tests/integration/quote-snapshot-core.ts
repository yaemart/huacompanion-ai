import assert from "node:assert/strict";
import pg from "pg";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { quotePrivateFixture } from "../helpers/quote-private-fixture";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { quoteV3StorageSession } from "../../src/cms/business/quote-v3-trusted";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const f = await quotePrivateFixture(p);
  const before = await databaseFingerprints(db);
  const flag = process.env.HUA_QUOTE_SNAPSHOT_ACCEPTANCE;
  try {
    delete process.env.HUA_QUOTE_SNAPSHOT_ACCEPTANCE;
    await assert.rejects(
      () => f.transaction((req) => quoteV3StorageSession(p, req)),
      {
        status: 503,
      },
      "a matching run ID is insufficient without the explicit quote purpose",
    );
  } finally {
    process.env.HUA_QUOTE_SNAPSHOT_ACCEPTANCE = flag;
  }
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log("PASS missing quote purpose rejects even with real matching DB/run identity");
  const core = await import("../../src/server/business/quote-v3-transaction").catch(() => ({}));
  assert.equal(
    typeof Reflect.get(core, "quoteV3Transaction"),
    "function",
    "full quote transaction boundary must exist",
  );
  const { quoteCoreLocks } = await import("../helpers/quote-core-locks");
  await quoteCoreLocks(f, db);
  const auth = await import("../../src/server/customer/quote-v3-auth").catch(() => ({}));
  assert.equal(
    typeof Reflect.get(auth, "authenticateQuoteV3Customer"),
    "function",
    "native quote customer proof must exist",
  );
  const { quoteCoreAuth } = await import("../helpers/quote-core-auth");
  const native = await quoteCoreAuth(f, db);
  const { quoteCoreOutcomes } = await import("../helpers/quote-core-outcomes");
  await quoteCoreOutcomes(f, db);
  const { quoteCoreReview } = await import("../helpers/quote-core-review");
  await quoteCoreReview(f, db, native);
  const receiptPath = "../../src/server/business/quote-v3-receipts";
  const receipts = await import(receiptPath).catch((error: { code?: string }) => {
    if (error.code !== "ERR_MODULE_NOT_FOUND") throw error;
    return {};
  });
  assert.equal(
    typeof Reflect.get(receipts, "readQuoteV3Receipt"),
    "function",
    "signed quote receipt reader must exist",
  );
  assert.equal(typeof Reflect.get(receipts, "writeQuoteV3Receipt"), "function");
  const { quoteCoreReceipts } = await import("../helpers/quote-core-receipts");
  await quoteCoreReceipts(f, db, native);
} finally {
  await p.destroy();
  await db.end();
}
process.exit(0);
