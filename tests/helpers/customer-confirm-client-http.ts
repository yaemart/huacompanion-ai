import assert from "node:assert/strict";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { quoteConfirmationRecovery } from "../../src/components/customer/quote-confirm-recovery";
import { quoteConfirmStorageKey } from "../../src/components/customer/quote-confirm-draft";
export async function confirmClientHTTP(p: Payload, admin: Staff, base: string) {
  const a = await businessCustomer(p),
    b = await businessCustomer(p),
    f = await businessCase(p, admin);
  await businessGrant(p, admin, a.account.id, "service-case", f.c.id);
  const original = await p.findGlobal({ slug: "customer-settings" });
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const target = {
    customerID: a.account.id,
    caseID: f.c.id,
    quoteID: f.quote.id,
    expectedQuoteUpdatedAt: f.quote.updatedAt,
  };
  try {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    const run = async (status: number, switchAfterIdentity = false, oldVersion = false) => {
      const slots = new Map<string, string>(),
        posts: { body: string; status: number }[] = [],
        reads: number[] = [];
      let token = a.token,
        expired = 0,
        unavailable: number | undefined;
      const storage = {
        getItem: (k: string) => slots.get(k) ?? null,
        setItem: (k: string, v: string) => {
          slots.set(k, v);
        },
        removeItem: (k: string) => {
          slots.delete(k);
        },
      };
      const request = async (url: string, init?: RequestInit) => {
        const r = await fetch(base + url, {
          ...init,
          headers: {
            cookie: "hua-customer=" + token,
            origin: base,
            "content-type": "application/json",
          },
        });
        if (init?.method === "POST") posts.push({ body: String(init.body), status: r.status });
        else {
          reads.push(r.status);
          if (switchAfterIdentity && url.startsWith("/api/business/customer?")) token = b.token;
        }
        return r;
      };
      const engine = quoteConfirmationRecovery({
        customerID: a.account.id,
        storage,
        request,
        expired: () => {
          expired++;
        },
        unavailable: (id) => {
          unavailable = id;
        },
      });
      const before = await databaseFingerprints(pool);
      const result = await engine.start(
        {
          ...target,
          expectedQuoteUpdatedAt: oldVersion
            ? "2000-01-01T00:00:00.000Z"
            : target.expectedQuoteUpdatedAt,
        },
        true,
      );
      assert.equal(result, false);
      assert.deepEqual(reads, [200, 200]);
      assert.equal(posts.length, 1);
      assert.equal(posts[0].status, status);
      const input = JSON.parse(posts[0].body);
      assert.deepEqual(
        Object.keys(input).sort(),
        ["action", "quote", "key", "expectedCustomerID", "expectedQuoteUpdatedAt"].sort(),
      );
      assert.equal(input.expectedCustomerID, a.account.id);
      assert.equal(input.quote, f.quote.id);
      assert.deepEqual(await databaseFingerprints(pool), before);
      if (status === 403) {
        assert.equal(expired, 1);
        assert.equal(slots.size, 0);
        assert.equal(engine.snapshot().draft, undefined);
      } else {
        const saved = JSON.parse(slots.get(quoteConfirmStorageKey)!);
        assert.equal(saved.body, posts[0].body);
        assert.equal(saved.key, input.key);
        assert.equal(saved.state, status === 409 ? "conflict" : "unknown");
        if (status === 404) {
          assert.equal(unavailable, f.c.id);
          assert.equal(engine.snapshot().draft, undefined);
        }
        engine.dispose();
        const restored = quoteConfirmationRecovery({ customerID: a.account.id, storage, request });
        await restored.retry();
        assert.deepEqual(
          posts.map((p) => p.body),
          [saved.body, saved.body],
        );
        assert.deepEqual(
          posts.map((p) => p.status),
          [status, status],
        );
        assert.equal(JSON.parse(slots.get(quoteConfirmStorageKey)!).body, saved.body);
        assert.deepEqual(await databaseFingerprints(pool), before);
      }
    };
    await run(403, true);
    await run(404);
    await businessGrant(p, admin, a.account.id, "service-case", f.c.id, "confirm-quote");
    await run(409, false, true);
    console.log(
      "PASS D3b2b1 native identity/POST switch403, view-only404 and version409, strict original body/key reload, all-table zero-write fingerprints; no new real success path",
    );
  } finally {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: original.enabled } });
  }
}
