import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { businessRead } from "../../src/server/business/service";
import { readAccessQuotes } from "../../src/server/customer/business-projection";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { businessCustomer, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { randomUUID } from "node:crypto";

export async function quoteProjectionIntegrity(p: Payload, db: pg.Client) {
  const x = await quoteLifecycleFixture(p, true);
  await quoteV3Action(p, x.f.actor, await x.send());
  const customer = await businessCustomer(p);
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  await businessGrant(p, x.f.admin, customer.account.id, "service-case", x.saved.case, "view");
  const read = () => readAccessQuotes(p, customer.identity, x.saved.case, { page: 1, limit: 25 });
  const frozen = await read();
  await x.f.retirePrice(x.f.price);
  await p.update({
    collection: "catalog-cost-versions",
    id: x.cost!.id,
    context: { versionStorageToken },
    data: { state: "retired", revision: x.cost!.revision + 1, retireReason: "PRIVATE_RETIRE" },
  });
  await providerCapabilityCommand(p, x.manager, {
    action: "pause",
    operationKey: randomUUID(),
    expectedActorID: x.f.manager.id,
    teamID: x.f.team.id,
    expectedRevision: x.f.capability.revision,
    id: x.f.capability.id,
    reason: "Fictional provider pause after sent",
  });
  await p.updateGlobal({
    slug: "public-company-settings",
    user: x.f.admin,
    data: { companyName: "CHANGED_COMPANY_AFTER_FREEZE" },
  });
  const before = await databaseFingerprints(db);
  const after = await read();
  assert.deepEqual(after.docs, frozen.docs);
  assert.equal(after.totalDocs, frozen.totalDocs);
  assert.deepEqual(
    (await businessRead(p, x.manager, x.saved.case)).quotes.find((q) => q.id === x.quote.id)!.lines,
    x.quote.lines,
  );
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B10 published history survives price/cost retirement, provider pause and company rename with zero writes",
  );

  const failures: unknown[] = [];
  const find = p.db.find.bind(p.db);
  for (const kind of ["review", "event-code", "unpublished", "missing", "foreign"] as const) {
    let injected = false;
    p.db.find = (async (args: Parameters<typeof find>[0]) => {
      const result = await find(args);
      if (kind === "event-code" && args.collection === "service-events") {
        return {
          ...result,
          docs: result.docs.map((row) => {
            if (Reflect.get(row, "action") !== "review") return row;
            injected = true;
            return { ...row, detail: { ...Reflect.get(row, "detail"), code: ["approved"] } };
          }),
        };
      }
      if (args.collection !== "service-quotes") return result;
      if (kind === "missing") {
        injected = true;
        return { ...result, docs: result.docs.slice(1) };
      }
      return {
        ...result,
        docs: result.docs.map((row) => {
          if (row.id !== x.quote.id) return row;
          injected = true;
          if (kind === "review") return { ...row, reviewStatus: "PRIVATE_UNVALIDATED_REASON" };
          if (kind === "unpublished") return { ...row, status: "draft", sentAt: null };
          if (kind === "foreign") return { ...row, serviceCase: x.f.foreignCase.c.id };
          return row;
        }),
      };
    }) as typeof find;
    try {
      await assert.rejects(
        kind === "unpublished" ? read : () => businessRead(p, x.manager, x.saved.case),
        { status: 503 },
        kind,
      );
      assert.equal(injected, true, kind + " must reach actual stored rows");
      assert.deepEqual(await databaseFingerprints(db), before);
      console.log(
        "PASS B10 actual adapter malformed " +
          kind +
          " refuses the entire read503 with zero writes",
      );
    } catch (error) {
      failures.push(error);
      console.error("FAIL B10 adapter " + kind, error);
    } finally {
      p.db.find = find;
    }
  }
  if (failures.length) throw new AggregateError(failures, "Projection integrity failures");
}
