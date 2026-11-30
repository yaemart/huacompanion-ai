import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { executeCutoverWithinTransaction } from "../../src/server/customer/access-cutover";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import {
  previewCustomerCutover,
  legacySourceDigest,
} from "../../src/server/customer/access-preview";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import type { ImportedCoverage } from "../../src/server/customer/access-types";
import { databaseFingerprints } from "./database-fingerprints";
import { cutoverFixture } from "./customer-cutover-fixture";

export async function testCutoverReview(
  p: Payload,
  admin: Staff,
  actor: StaffAccessActor,
  f: Awaited<ReturnType<typeof cutoverFixture>>,
): Promise<void> {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const run = (command: unknown, payload = p) =>
    accessTransaction(payload, "cutover", (req) =>
      executeCutoverWithinTransaction(payload, actor, command, req),
    );
  const failures: unknown[] = [];
  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log(`PASS B2b review: ${name}`);
    } catch (error) {
      failures.push(error);
      console.log(`FAIL B2b review: ${name}: ${String(error)}`);
    }
  };
  const marker = (
    await p.find({
      collection: "customer-access-cutovers",
      where: { customer: { equals: f.customer.id } },
      depth: 0,
      limit: 1,
    })
  ).docs[0];
  const original = marker.coverage as unknown as ImportedCoverage[];
  const rejectReplay = async (coverage: ImportedCoverage[]) => {
    try {
      await pool.query("UPDATE customer_access_cutovers SET coverage=$1::jsonb WHERE id=$2", [
        JSON.stringify(coverage),
        marker.id,
      ]);
      const before = await databaseFingerprints(pool);
      await assert.rejects(() => run(f.command), { status: 503 });
      assert.deepEqual(await databaseFingerprints(pool), before);
    } finally {
      await pool.query("UPDATE customer_access_cutovers SET coverage=$1::jsonb WHERE id=$2", [
        JSON.stringify(original),
        marker.id,
      ]);
    }
  };
  await check(
    "replay rejects an omitted entire legacy mapping even when unique target counts match",
    () => rejectReplay(original.slice(0, 1)),
  );
  await check(
    "replay binds each outer mapping to this cutover, not a foreign account marker",
    async () => {
      const context = { customerAccessWriteToken };
      const customer = await p.create({
        collection: "customer-accounts",
        data: {
          email: `${randomUUID()}@example.invalid`,
          active: true,
          verifiedAt: new Date().toISOString(),
        },
      });
      const link = await p.create({
        collection: "customer-inquiry-links",
        data: {
          customer: customer.id,
          inquiry: f.inquiry.id,
          conversation: f.conversation.id,
          verifiedBy: admin.id,
          verificationReason: "Fictional other account identity",
          verifiedAt: new Date().toISOString(),
          active: true,
          dedupe: randomUUID(),
        },
      });
      const foreign = await p.create({
        collection: "customer-access-cutovers",
        context,
        data: {
          customer: customer.id,
          kind: "import",
          revision: 1,
          appliedBy: admin.id,
          appliedAt: new Date().toISOString(),
          baselineDigest: "a".repeat(64),
          coverage: [],
          reviewCases: [f.serviceCase!.id],
        },
      });
      const ids: number[] = [];
      for (const target of [
        { kind: "inquiry" as const, id: f.inquiry.id },
        { kind: "service-case" as const, id: f.serviceCase!.id },
      ]) {
        const grant = await p.create({
          collection: "customer-business-grants",
          context,
          data: {
            customer: customer.id,
            targetKind: target.kind,
            ...(target.kind === "inquiry" ? { inquiry: target.id } : { serviceCase: target.id }),
            capability: "view",
            revision: 1,
          },
        });
        const source = await p.create({
          collection: "customer-grant-sources",
          context,
          data: {
            grant: grant.id,
            kind: "legacy-import",
            legacyLink: link.id,
            cutover: foreign.id,
            evidence: link.verificationReason,
            reason: "Fictional foreign coverage fixture",
            createdBy: admin.id,
            grantedAt: new Date().toISOString(),
          },
        });
        ids.push(source.id);
      }
      const entry: ImportedCoverage = {
        legacyLinkID: link.id,
        sourceDigest: legacySourceDigest(link),
        inquiryID: f.inquiry.id,
        caseIDs: [f.serviceCase!.id],
        conversationID: f.conversation.id,
        messageState: "unavailable",
        sourceIDs: ids,
      };
      await p.update({
        collection: "customer-access-cutovers",
        id: foreign.id,
        context,
        data: { coverage: [entry] },
      });
      await rejectReplay([{ ...entry, sourceIDs: original[0].sourceIDs }, original[1]]);
    },
  );
  await check(
    "first apply of disabled or unverified snapshot returns409, replay remains denied404",
    async () => {
      for (const data of [{ active: false }, { verifiedAt: null }]) {
        const next = await cutoverFixture(p, admin, actor);
        await p.update({ collection: "customer-accounts", id: next.customer.id, data });
        const before = await databaseFingerprints(pool);
        await assert.rejects(() => run(next.command), { status: 409 });
        assert.deepEqual(await databaseFingerprints(pool), before);
      }
      try {
        await p.update({
          collection: "customer-accounts",
          id: f.customer.id,
          data: { active: false },
        });
        const before = await databaseFingerprints(pool);
        await assert.rejects(() => run(f.command), { status: 404 });
        assert.deepEqual(await databaseFingerprints(pool), before);
      } finally {
        await p.update({
          collection: "customer-accounts",
          id: f.customer.id,
          data: { active: true },
        });
      }
    },
  );
  await check(
    "legacy evidence uses the same Unicode character bounds as imported sources",
    async () => {
      const next = await cutoverFixture(p, admin, actor);
      const evidence = "𠮷野家身份核验完成";
      assert.equal(evidence.length, 10);
      assert.equal([...evidence].length, 9);
      await p.update({
        collection: "customer-inquiry-links",
        id: next.links[0].id,
        data: { verificationReason: evidence },
      });
      const preview = await previewCustomerCutover(p, actor, next.customer.id);
      const before = await databaseFingerprints(pool);
      await assert.rejects(() => run({ ...next.command, baselineDigest: preview.baselineDigest }), {
        status: 409,
      });
      assert.ok(preview.blocked.some((b) => b.code === "invalid-source"));
      assert.deepEqual(await databaseFingerprints(pool), before);
      await p.update({
        collection: "customer-inquiry-links",
        id: next.links[0].id,
        data: { verificationReason: evidence + "。" },
      });
      const valid = await previewCustomerCutover(p, actor, next.customer.id);
      assert.deepEqual(valid.blocked, []);
      assert.equal(
        (await run({ ...next.command, baselineDigest: valid.baselineDigest })).importedViews,
        2,
      );
    },
  );
  await check("complete source set replay follows actual capped database pages", async () => {
    const pages: number[] = [];
    const capped = new Proxy(p, {
      get(target, key) {
        if (key === "find")
          return ((args: Parameters<Payload["find"]>[0]) => {
            if (
              args.collection === "customer-grant-sources" &&
              args.where &&
              "cutover" in args.where
            ) {
              pages.push(args.page ?? 1);
              return p.find({ ...args, limit: 1 });
            }
            return p.find(args);
          }) as Payload["find"];
        const value = Reflect.get(target, key);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
    const before = await databaseFingerprints(pool);
    assert.equal((await run(f.command, capped)).replayed, true);
    assert.ok(pages.includes(4), "all four original sources must be read across capped pages");
    assert.deepEqual(await databaseFingerprints(pool), before);
  });
  assert.equal(failures.length, 0, failures.map(String).join("\n"));
}
