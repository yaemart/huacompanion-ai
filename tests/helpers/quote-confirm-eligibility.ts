import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteConfirmFixture, type ConfirmUnderTest } from "./quote-confirm-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { quoteCatalogOptions } from "../../src/server/business/quote-v3-catalog";

export async function quoteConfirmEligibility(
  p: Payload,
  db: pg.Client,
  confirm: ConfirmUnderTest,
) {
  const failures: unknown[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log("PASS B11 " + name);
    } catch (error) {
      failures.push(error);
      console.error("FAIL B11 " + name, error);
    }
  }
  await check(
    "original price A retired with B effective still confirms frozen A; cost retirement never queries application cost/proof rows",
    async () => {
      const f = await quoteConfirmFixture(p, false, true);
      await f.x.f.retirePrice(f.x.f.price);
      await f.x.f.createPrice({ baseMinor: 22222 });
      assert.ok(f.x.cost);
      await p.update({
        collection: "catalog-cost-versions",
        id: f.x.cost.id,
        context: { versionStorageToken },
        data: {
          state: "retired",
          revision: f.x.cost.revision + 1,
          retireReason: "Internal cost status must not stop customer confirmation",
        },
      });
      const one = p.db.findOne.bind(p.db),
        find = p.db.find.bind(p.db);
      const forbidden = new Set([
        "catalog-cost-versions",
        "service-quote-cost-snapshots",
        "service-quote-v3-review-proofs",
      ]);
      let queries = 0;
      p.db.findOne = (async (args: Parameters<typeof one>[0]) => {
        if (forbidden.has(args.collection)) {
          queries++;
          throw Error("No customer private-cost/proof read");
        }
        return one(args);
      }) as typeof one;
      p.db.find = (async (args: Parameters<typeof find>[0]) => {
        if (forbidden.has(args.collection)) {
          queries++;
          throw Error("No customer private-cost/proof read");
        }
        return find(args);
      }) as typeof find;
      try {
        assert.deepEqual(await confirm(p, f.principal, f.body), {
          case: f.x.saved.case,
          quote: f.x.quote.id,
        });
        assert.equal(queries, 0);
        assert.equal((await f.row())!.contractFingerprint, f.body.expectedQuoteFingerprint);
      } finally {
        p.db.findOne = one;
        p.db.find = find;
      }
    },
  );
  for (const kind of [
    "pause",
    "still-eligible-semantics",
    "staff-name",
    "company-name",
    "collection-off",
  ] as const)
    await check(
      "first confirmation rejects current " + kind + "409 with all-table zero writes",
      async () => {
        const f = await quoteConfirmFixture(p, false, kind === "collection-off");
        if (kind === "pause")
          await providerCapabilityCommand(p, f.x.manager, {
            action: "pause",
            operationKey: randomUUID(),
            expectedActorID: f.x.f.manager.id,
            teamID: f.x.f.team.id,
            expectedRevision: f.x.f.capability.revision,
            id: f.x.f.capability.id,
            reason: "Explicit changed current qualification",
          });
        if (kind === "still-eligible-semantics")
          await p.update({
            collection: "provider-capabilities",
            id: f.x.f.capability.id,
            context: { capabilityWriteToken },
            data: {
              revision: f.x.f.capability.revision + 1,
              qualificationBasis: "Changed same-eligible basis",
            },
          });
        if (kind === "still-eligible-semantics") {
          const line = f.x.quote.lines[0];
          const options = await quoteCatalogOptions(p, f.x.f.actor, {
            expectedActorID: f.x.f.operator.id,
            caseID: f.x.saved.case,
            expectedCaseRevision: (
              await p.findByID({ collection: "service-cases", id: f.x.saved.case })
            ).revision,
            productKey: line.productKey,
            actionCode: line.actionCode,
            currency: f.x.quote.currency,
            unit: line.unit,
            city: line.serviceWindow.city,
            language: line.serviceWindow.language,
            startsAt: line.serviceWindow.startsAt,
            endsAt: line.serviceWindow.endsAt,
          });
          assert.ok(
            options.capabilities.some((c) => c.id === f.x.f.capability.id),
            "changed semantics must remain independently eligible",
          );
        }
        if (kind === "staff-name")
          await p.update({
            collection: "staff",
            id: f.x.f.operator.id,
            user: f.x.f.admin,
            data: { name: "Changed current execution name" },
          });
        if (kind === "company-name")
          await p.updateGlobal({
            slug: "public-company-settings",
            user: f.x.f.admin,
            data: { companyName: "Changed current contracting company" },
          });
        if (kind === "collection-off")
          await p.updateGlobal({
            slug: "public-company-settings",
            user: f.x.f.admin,
            data: { allowQuoteCollection: false },
          });
        const before = await databaseFingerprints(db);
        await assert.rejects(() => confirm(p, f.principal, f.body), { status: 409 });
        assert.deepEqual(await databaseFingerprints(db), before);
      },
    );
  for (const kind of ["missing-link", "link-price", "price-definition", "send-signature"] as const)
    await check(
      "actual " + kind + " corruption refuses503 before any confirmation write",
      async () => {
        const f = await quoteConfirmFixture(p);
        const before = await databaseFingerprints(db);
        const one = p.db.findOne.bind(p.db);
        let touched = false;
        p.db.findOne = (async (args: Parameters<typeof one>[0]) => {
          const row = await one(args);
          if (!row) return row;
          if (
            (args.collection === "service-quote-catalog-links" && kind.startsWith("link")) ||
            (args.collection === "service-quote-catalog-links" && kind === "missing-link")
          ) {
            touched = true;
            return kind === "missing-link" ? null : { ...row, price: f.x.f.price.id + 1000000 };
          }
          if (kind === "price-definition" && args.collection === "catalog-price-versions") {
            touched = true;
            const definition = Reflect.get(row, "definition");
            return { ...row, definition: { ...definition, baseMinor: 99999 } };
          }
          if (
            kind === "send-signature" &&
            args.collection === "service-quote-v3-receipts" &&
            Reflect.get(row, "record").action === "send"
          ) {
            touched = true;
            return {
              ...row,
              record: { ...Reflect.get(row, "record"), resultDigest: "0".repeat(64) },
            };
          }
          return row;
        }) as typeof one;
        try {
          await assert.rejects(() => confirm(p, f.principal, f.body), { status: 503 });
          assert.equal(touched, true, "must alter the actual relevant returned row");
          assert.deepEqual(await databaseFingerprints(db), before);
        } finally {
          p.db.findOne = one;
        }
      },
    );
  for (const kind of ["confirmedBy", "confirmedAt", "status"] as const)
    await check(
      "original confirmation receipt refuses regressed " + kind + "503 without writes",
      async () => {
        const f = await quoteConfirmFixture(p);
        await confirm(p, f.principal, f.body);
        const before = await databaseFingerprints(db);
        const one = p.db.findOne.bind(p.db);
        let touched = false;
        p.db.findOne = (async (args: Parameters<typeof one>[0]) => {
          const row = await one(args);
          if (!row || args.collection !== "service-quotes") return row;
          touched = true;
          return {
            ...row,
            [kind]:
              kind === "confirmedBy"
                ? f.customer.account.id + 1000000
                : kind === "confirmedAt"
                  ? "2020-01-01T00:00:00.000Z"
                  : "draft",
          };
        }) as typeof one;
        try {
          await assert.rejects(() => confirm(p, f.principal, f.body), { status: 503 });
          assert.equal(touched, true);
          assert.deepEqual(await databaseFingerprints(db), before);
        } finally {
          p.db.findOne = one;
        }
      },
    );
  if (failures.length) throw new AggregateError(failures, "B11 current eligibility checks failed");
}
