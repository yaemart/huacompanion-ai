import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { writeFileSync, existsSync } from "node:fs";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { databaseFingerprints } from "./database-fingerprints";
import { quoteConfirmationRecovery } from "../../src/components/customer/quote-confirm-recovery";
import { quoteConfirmStorageKey } from "../../src/components/customer/quote-confirm-draft";
import {
  acceptanceBase,
  acceptancePost,
  type acceptanceServer,
} from "./customer-acceptance-server";
import type { AcceptanceFixture } from "./customer-acceptance-fixtures";

export async function acceptanceRecovery(
  f: AcceptanceFixture,
  server: Awaited<ReturnType<typeof acceptanceServer>>,
) {
  const pool = (f.p.db as unknown as PostgresAdapter).pool;
  const dropped = async (path: string, body: unknown) => {
    writeFileSync(".local/d4c-drop-response.json", JSON.stringify({ path }), { mode: 0o600 });
    await assert.rejects(async () => {
      const r = await acceptancePost(path, body, f.headers);
      await r.json();
    }, TypeError);
    assert.equal(
      existsSync(".local/d4c-drop-response.json"),
      false,
      "actual200 consumed one response-loss flag",
    );
  };
  const cutover = await f.cutover(f.a.account.id);
  const original = JSON.stringify(cutover);
  await dropped("/api/customer/access", original);
  const afterCutover = await databaseFingerprints(pool);
  await server.restart();
  const replay = await acceptancePost("/api/customer/access", original, f.headers);
  assert.equal(replay.status, 200);
  const cutoverReceipt = await replay.json();
  assert.equal(cutoverReceipt.replayed, true);
  assert.equal(cutoverReceipt.importedViews, 2);
  assert.equal(cutoverReceipt.confirmedCases, 0);
  assert.deepEqual(cutoverReceipt.reviewCases, [f.historical.c.id]);
  assert.deepEqual(await databaseFingerprints(pool), afterCutover);
  assert.deepEqual(
    await f.p.findByID({ collection: "service-quotes", id: f.historical.quote.id }),
    f.oldQuote,
  );
  assert.deepEqual(
    await f.p.find({
      collection: "service-events",
      where: { serviceCase: { equals: f.historical.c.id } },
    }),
    f.oldEvents,
  );
  assert.equal(
    (
      await f.p.count({
        collection: "customer-business-grants",
        where: {
          and: [
            { customer: { equals: f.a.account.id } },
            { capability: { equals: "confirm-quote" } },
            { serviceCase: { equals: f.historical.c.id } },
          ],
        },
      })
    ).totalDocs,
    0,
    "identity verification and accepted history do not create confirmation ability",
  );
  const changed = await acceptancePost(
    "/api/customer/access",
    { ...cutover, reason: "Different fictional intent with same key" },
    f.headers,
  );
  assert.equal(changed.status, 409);
  assert.deepEqual(await databaseFingerprints(pool), afterCutover);
  const conversionB = await f.cutover(f.b.account.id);
  assert.equal((await acceptancePost("/api/customer/access", conversionB, f.headers)).status, 200);
  const view = await f.grant(f.a.account.id, f.service.c.id, "view", { view: 0, confirm: 0 });
  await dropped("/api/customer/access", JSON.stringify(view));
  const afterGrant = await databaseFingerprints(pool);
  const grantReplay = await f.act(view);
  assert.equal(grantReplay.replayed, true);
  assert.deepEqual(await databaseFingerprints(pool), afterGrant);
  await f.act(
    await f.grant(f.a.account.id, f.service.c.id, "confirm-quote", grantReplay.revisions),
  );
  await f.act(await f.grant(f.b.account.id, f.service.c.id, "view", { view: 0, confirm: 0 }));
  const cookie = { cookie: "hua-customer=" + f.a.token };
  const slots = new Map<string, string>();
  const posts: string[] = [];
  const storage = {
    getItem: (k: string) => slots.get(k) ?? null,
    setItem: (k: string, v: string) => {
      slots.set(k, v);
    },
    removeItem: (k: string) => {
      slots.delete(k);
    },
  };
  const request = (url: string, init?: RequestInit) => {
    if (init?.method === "POST") posts.push(String(init.body));
    return fetch(acceptanceBase + url, {
      ...init,
      headers: { ...cookie, origin: acceptanceBase, "content-type": "application/json" },
    });
  };
  const first = quoteConfirmationRecovery({ customerID: f.a.account.id, storage, request });
  writeFileSync(
    ".local/d4c-drop-response.json",
    JSON.stringify({ path: "/api/business/customer" }),
    { mode: 0o600 },
  );
  assert.equal(
    await first.start(
      {
        customerID: f.a.account.id,
        caseID: f.service.c.id,
        quoteID: f.service.quote.id,
        expectedQuoteUpdatedAt: f.service.quote.updatedAt,
      },
      true,
    ),
    false,
  );
  assert.equal(existsSync(".local/d4c-drop-response.json"), false);
  const draft = JSON.parse(slots.get(quoteConfirmStorageKey)!);
  assert.equal(draft.state, "unknown");
  const committed = await databaseFingerprints(pool);
  await server.restart();
  first.dispose();
  const restored = quoteConfirmationRecovery({ customerID: f.a.account.id, storage, request });
  assert.equal(
    await restored.retry(),
    true,
    "real client recovery engine replays actual committed confirmation",
  );
  assert.equal(posts.length, 2);
  assert.equal(posts[0], posts[1]);
  assert.equal(posts[0], draft.body);
  assert.equal(slots.size, 0);
  assert.deepEqual(await databaseFingerprints(pool), committed);
  const companyContactPage = await fetch(
    acceptanceBase + `/api/business/customer?resource=cases&expectedCustomerID=${f.b.account.id}`,
    {
      headers: { cookie: "hua-customer=" + f.b.token },
    },
  );
  assert.equal(companyContactPage.status, 200);
  const companyCases = await companyContactPage.json();
  assert.equal(companyCases.totalDocs, 1);
  assert.equal(companyCases.docs[0].id, f.service.c.id);
  assert.deepEqual(companyCases.docs[0].capabilities, { view: true, confirmQuote: false });
  const otherContactHistory = await fetch(
    acceptanceBase +
      `/api/business/customer?resource=quotes&caseID=${f.historical.c.id}&expectedCustomerID=${f.b.account.id}`,
    {
      headers: { cookie: "hua-customer=" + f.b.token },
    },
  );
  assert.equal(
    otherContactHistory.status,
    404,
    "same company contact does not inherit the other contact's historical service",
  );
  assert.deepEqual(await databaseFingerprints(pool), committed);
  const foreign = await acceptancePost(
    "/api/business/customer",
    { ...JSON.parse(draft.body), expectedCustomerID: f.b.account.id },
    { cookie: "hua-customer=" + f.b.token },
  );
  assert.equal(foreign.status, 404);
  assert.deepEqual(await databaseFingerprints(pool), committed);
  const noSource = await acceptancePost(
    "/api/business/customer",
    {
      action: "confirm",
      quote: f.service.quote.id,
      key: randomUUID(),
      expectedCustomerID: f.b.account.id,
      expectedQuoteUpdatedAt: f.service.quote.updatedAt,
    },
    { cookie: "hua-customer=" + f.b.token },
  );
  assert.equal(noSource.status, 404);
  assert.deepEqual(await databaseFingerprints(pool), committed);
  console.log(
    "PASS D4c real HTTP apply/grant/confirm committed response loss, original bodies/keys, process restarts and two-contact capability isolation",
  );
  return { cutover, view, confirmationBody: draft.body };
}
