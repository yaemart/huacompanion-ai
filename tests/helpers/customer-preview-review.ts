import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { previewCustomerCutover } from "../../src/server/customer/access-preview";
import { transactionSession } from "../../src/server/db-types";
import { databaseFingerprints } from "./database-fingerprints";

export async function testPreviewReview(
  p: Payload,
  actor: StaffAccessActor,
  customerID: number,
  inquiryID: number,
  linkID: number,
  conversationID: number,
): Promise<void> {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const run = (payload = p) => previewCustomerCutover(payload, actor, customerID);
  const failures: unknown[] = [];
  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log(`PASS preview final review: ${name}`);
    } catch (error) {
      failures.push(error);
      console.log(`FAIL preview final review: ${name}: ${String(error)}`);
    }
  };
  await check("deep raw JSON is unavailable but fully digested without blocking", async () => {
    let nested: unknown = "fictional-deep-value";
    for (let i = 0; i < 40; i++) nested = [nested];
    await pool.query("UPDATE support_conversations SET inquiry_links=$1::jsonb WHERE id=$2", [
      JSON.stringify(nested),
      conversationID,
    ]);
    const before = await databaseFingerprints(pool);
    const first = await run();
    assert.deepEqual(first.blocked, []);
    assert.equal(first.links[0].messageState, "unavailable");
    assert.equal(first.cases.length, 1);
    assert.deepEqual(await databaseFingerprints(pool), before);
    nested = [nested, "another-deep-value"];
    await pool.query("UPDATE support_conversations SET inquiry_links=$1::jsonb WHERE id=$2", [
      JSON.stringify(nested),
      conversationID,
    ]);
    const changed = await databaseFingerprints(pool);
    assert.notEqual((await run()).baselineDigest, first.baselineDigest);
    assert.deepEqual(await databaseFingerprints(pool), changed);
  });
  await pool.query("UPDATE support_conversations SET inquiry_links=NULL WHERE id=$1", [
    conversationID,
  ]);
  await check(
    "contradictory revocation metadata and blank source key block the whole preview",
    async () => {
      const original = (
        await pool.query(
          "SELECT revocation_reason,dedupe FROM customer_inquiry_links WHERE id=$1",
          [linkID],
        )
      ).rows[0];
      for (const column of ["revocation_reason", "dedupe"] as const) {
        try {
          await pool.query(`UPDATE customer_inquiry_links SET ${column}=$1 WHERE id=$2`, [
            column === "dedupe" ? "" : "Fictional leftover revocation",
            linkID,
          ]);
          const before = await databaseFingerprints(pool);
          const result = await run();
          assert.ok(result.blocked.some((b) => b.code === "invalid-source"));
          assert.deepEqual(result.links, []);
          assert.deepEqual(result.cases, []);
          assert.deepEqual(await databaseFingerprints(pool), before);
        } finally {
          await pool.query(`UPDATE customer_inquiry_links SET ${column}=$1 WHERE id=$2`, [
            original[column],
            linkID,
          ]);
        }
      }
    },
  );
  await check(
    "one coherent conversation snapshot during a real independent support write",
    async () => {
      const inquiry = await p.findByID({ collection: "inquiries", id: inquiryID });
      const oldA = [{ reference: inquiry.reference, key: "old-a" }];
      const oldB = [{ reference: inquiry.reference, key: "old-b" }];
      await pool.query("UPDATE support_conversations SET inquiry_links=$1::jsonb WHERE id=$2", [
        JSON.stringify(oldA),
        conversationID,
      ]);
      const other = await p.create({
        collection: "support-conversations",
        data: {
          visitorHash: randomUUID(),
          startKey: randomUUID(),
          locale: "en",
          mode: "human",
          status: "open",
          aiRevision: 1,
          revision: 1,
          inquiryLinks: oldB,
        },
      });
      const links = (
        await p.find({
          collection: "customer-inquiry-links",
          where: { customer: { equals: customerID } },
          sort: "id",
          pagination: false,
        })
      ).docs;
      await p.update({
        collection: "customer-inquiry-links",
        id: links[1].id,
        data: { conversation: other.id },
      });
      const oldDigest = (await run()).baselineDigest;
      let updated = false;
      const writeBoth = async () => {
        if (updated) return;
        updated = true;
        // Independent support locking, never the preview's business/customer/authority locks.
        const writer = await pool.connect();
        try {
          await writer.query("BEGIN");
          await writer.query("SELECT pg_advisory_xact_lock(726280)");
          await writer.query(
            "UPDATE support_conversations SET inquiry_links=CASE WHEN id=$1 THEN $3::jsonb ELSE $4::jsonb END WHERE id IN ($1,$2)",
            [
              conversationID,
              other.id,
              JSON.stringify([{ reference: inquiry.reference, key: "new-a" }]),
              JSON.stringify([{ reference: inquiry.reference, key: "new-b" }]),
            ],
          );
          await writer.query("COMMIT");
        } catch (error) {
          await writer.query("ROLLBACK");
          throw error;
        } finally {
          writer.release();
        }
      };
      const begin = p.db.beginTransaction.bind(p.db);
      const executeRestores: (() => void)[] = [];
      p.db.beginTransaction = (async (...args: Parameters<typeof begin>) => {
        const id = await begin(...args);
        if (id) {
          const db = transactionSession(p, id).db;
          const original = db.execute.bind(db);
          db.execute = (async (...query: Parameters<typeof original>) => {
            const result = await original(...query);
            if (result.rows?.some((row) => Object.hasOwn(row as object, "inquiry_links")))
              await writeBoth();
            return result;
          }) as typeof db.execute;
          executeRestores.push(() => {
            db.execute = original;
          });
        }
        return id;
      }) as typeof p.db.beginTransaction;
      const raced = new Proxy(p, {
        get(target, key) {
          if (key === "findByID")
            return (async (args: Parameters<Payload["findByID"]>[0]) => {
              const result = await p.findByID(args);
              if (args.collection === "support-conversations" && args.id === conversationID)
                await writeBoth();
              return result;
            }) as Payload["findByID"];
          const value = Reflect.get(target, key);
          return typeof value === "function" ? value.bind(target) : value;
        },
      });
      let actual: Awaited<ReturnType<typeof run>>;
      try {
        actual = await run(raced);
      } finally {
        p.db.beginTransaction = begin;
        for (const restore of executeRestores) restore();
      }
      assert.equal(
        updated,
        true,
        "the real support transaction must commit during the read boundary",
      );
      const afterWriter = await databaseFingerprints(pool);
      const newDigest = (await run()).baselineDigest;
      assert.notEqual(newDigest, oldDigest);
      assert.ok(
        [oldDigest, newDigest].includes(actual.baselineDigest),
        "preview must never digest old A with new B",
      );
      assert.deepEqual(await databaseFingerprints(pool), afterWriter);
    },
  );
  assert.equal(failures.length, 0, failures.map(String).join("\n"));
}
