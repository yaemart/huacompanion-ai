import assert from "node:assert/strict";
import type pg from "pg";
import type { QuoteV3CreateIntent } from "../../src/lib/quote-v3-types";
import {
  assemblyProvider,
  type AssemblyFixture,
  type AssemblyResolve,
} from "./quote-assembly-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { randomUUID } from "node:crypto";
import { reviewProvider } from "../../src/server/provider-review";

export async function quoteAssemblyParties(
  f: AssemblyFixture,
  intent: QuoteV3CreateIntent,
  resolve: AssemblyResolve,
  db: pg.Client,
) {
  async function denied(body: unknown, status: number) {
    const before = await databaseFingerprints(db);
    await assert.rejects(() => resolve(body), { status });
    assert.deepEqual(await databaseFingerprints(db), before);
  }
  for (const kind of ["manual", "staff"]) {
    const bad = structuredClone(intent);
    Reflect.set(bad.quote.lines[0].responsibility, "payee", {
      kind,
      id: f.other.id,
      name: "Fictional",
      basisRef: "basis",
      duty: "duty",
    });
    await denied(bad, 400);
  }
  for (const name of [
    "Ｆｉｃｔｉｏｎａｌ verified HUA company",
    "Fictional. verified HUA company\u200b",
    "Fictional verified HUA company\ufe0f",
    "HUA Companion",
    "华伴",
  ]) {
    const bad = structuredClone(intent);
    Reflect.set(bad.quote.lines[0].responsibility, "undertaking", {
      kind: "manual",
      name,
      basisRef: "basis",
      duty: "duty",
    });
    await denied(bad, 409);
  }
  const manual = structuredClone(intent);
  Reflect.set(manual.quote.lines[0].responsibility, "aftercare", {
    kind: "manual",
    name: "Fictional independent aftercare",
    basisRef: "PRIVATE_MANUAL_BASIS",
    duty: "Explicit aftercare",
  });
  assert.equal(
    (await resolve(manual)).quote.lines[0].responsibilitySnapshot.aftercare.name,
    "Fictional independent aftercare",
  );
  const staff = structuredClone(intent);
  staff.quote.lines[0].responsibility.contracting = {
    kind: "staff",
    id: f.other.id,
    basisRef: "basis",
    duty: "duty",
  };
  await resolve(staff);
  await f.p.update({ collection: "staff", id: f.other.id, user: f.admin, data: { active: false } });
  await denied(staff, 409);
  staff.quote.lines[0].responsibility.contracting = {
    kind: "staff",
    id: f.foreignOperator.id,
    basisRef: "basis",
    duty: "duty",
  };
  await denied(staff, 409);
  const provider = await assemblyProvider(f);
  const third = structuredClone(intent);
  third.quote.lines[0].responsibility.payee = {
    kind: "provider",
    id: provider.id,
    basisRef: "PRIVATE_PAYEE_BASIS",
    duty: "Explicit receiving duty",
  };
  third.quote.lines[0].paymentArrangement.kind = "pay-third-party";
  assert.equal(
    (await resolve(third)).quote.lines[0].responsibilitySnapshot.payee.name,
    provider.organisation,
  );
  const contradiction = structuredClone(third);
  contradiction.quote.lines[0].paymentArrangement.kind = "pay-hua";
  await denied(contradiction, 400);
  const collected = structuredClone(intent);
  collected.quote.lines[0].paymentArrangement = {
    ...collected.quote.lines[0].paymentArrangement,
    kind: "hua-collects-for-third-party",
    collection: {
      beneficiary: {
        kind: "provider",
        id: provider.id,
        basisRef: "PRIVATE_BENEFICIARY_BASIS",
        duty: "Explicit beneficiary duty",
      },
      reason: "COLLECTION_PRIVATE",
      customerNote: "Explicit collection disclosure",
    },
  };
  await denied(collected, 409);
  await f.p.updateGlobal({
    slug: "public-company-settings",
    user: f.admin,
    data: { allowQuoteCollection: true },
  });
  const result = await resolve(collected);
  assert.equal(
    result.quote.lines[0].paymentArrangement.collection?.beneficiary.name,
    provider.organisation,
  );
  assert.equal(result.lines[0].reference.collectionReason, "COLLECTION_PRIVATE");
  assert.equal(JSON.stringify(result.quote).includes("COLLECTION_PRIVATE"), false);
  const foreign = await assemblyProvider(f, f.foreign.id);
  collected.quote.lines[0].paymentArrangement.collection!.beneficiary.id = foreign.id;
  await denied(collected, 409);
  const current = await f.p.findByID({ collection: "providers", id: provider.id, depth: 0 });
  await reviewProvider(f.p, f.admin, {
    id: provider.id,
    key: randomUUID(),
    status: "paused",
    updatedAt: current.updatedAt,
    reason: "Fictional paused payee",
  });
  await denied(third, 409);
  const paused = await f.p.findByID({ collection: "providers", id: provider.id, depth: 0 });
  await reviewProvider(f.p, f.admin, {
    id: provider.id,
    key: randomUUID(),
    status: "verified",
    updatedAt: paused.updatedAt,
    reason: "Fictional reverified payee",
  });
  await f.p.update({
    collection: "providers",
    id: provider.id,
    user: f.admin,
    data: { organisation: "HUA Companion\ufe0f" },
  });
  await denied(third, 409);
  await f.p.updateGlobal({
    slug: "public-company-settings",
    user: f.admin,
    data: { companyName: "" },
  });
  await denied(intent, 503);
  await f.p.updateGlobal({
    slug: "public-company-settings",
    user: f.admin,
    data: { companyName: "Fictional verified HUA company", allowQuoteCollection: false },
  });
  console.log(
    "PASS B06b six-party current names/scope, manual/staff payee rejection, normalized company aliases, collection closure/contradictions and private reason projection",
  );
}
