import assert from "node:assert/strict";
import { mock } from "node:test";
import type pg from "pg";
import type { QuoteV3CreateIntent } from "../../src/lib/quote-v3-types";
import {
  assemblyCost,
  assemblyProvider,
  type AssemblyFixture,
  type AssemblyResolve,
} from "./quote-assembly-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteAssemblyReview(
  f: AssemblyFixture,
  base: QuoteV3CreateIntent,
  resolve: AssemblyResolve,
  db: pg.Client,
) {
  const failures: string[] = [];
  async function check(name: string, run: () => Promise<void>) {
    try {
      await run();
      console.log("PASS B06b review " + name);
    } catch (error) {
      failures.push(name);
      console.log("FAIL B06b review " + name, error);
    }
  }
  async function denied(body: unknown, status: number, actor = f.actors.get(f.operator.id)!) {
    const before = await databaseFingerprints(db);
    const seq = (await db.query("SELECT last_value,is_called FROM service_quotes_id_seq")).rows;
    await assert.rejects(() => resolve(body, actor), { status });
    assert.deepEqual(await databaseFingerprints(db), before);
    assert.deepEqual(
      (await db.query("SELECT last_value,is_called FROM service_quotes_id_seq")).rows,
      seq,
    );
  }
  const cap = await f.createCapability(f.operator, { actionCode: "arrival-coordination" });
  const originalScope = (f.price.definition as Record<string, unknown>).scopeSnapshot as Record<
    string,
    unknown
  >;
  for (const [field, changes] of [
    ["taxNote", { taxNote: "\u200b" }],
    ["scope", { scopeSnapshot: { ...originalScope, included: "\u200b" } }],
    ["conditions", { priceMode: "from", priceConditions: "\u200b" }],
  ] as const) {
    const price = await f.createPrice({ actionCode: "arrival-coordination", ...changes });
    const body = structuredClone(base);
    Object.assign(body.quote.lines[0], {
      actionCode: "arrival-coordination",
      priceID: price.id,
      capabilityID: cap.id,
      adjustment: {
        unitMinor: 10000,
        reason: "Private explicit basis",
        customerNote: "Explicit final price",
      },
      conditionsAcknowledgement: "Explicit conditions",
    });
    await check("approved catalogue " + field + " incompatible with B02 refuses", () =>
      denied(body, 503),
    );
    await f.retirePrice(price);
  }
  const templates = [
    {
      category: "arrival" as const,
      enabled: true,
      included: base.quote.included,
      excluded: base.quote.excluded,
      terms: base.quote.terms,
    },
  ];
  const settings = await f.p.updateGlobal({
    slug: "quote-template-settings",
    user: f.admin,
    data: { templates },
  });
  const templated = structuredClone(base);
  templated.quote.termsSource = {
    kind: "template",
    templateKey: "arrival",
    sourceUpdatedAt: settings.updatedAt!,
  };
  await resolve(templated);
  const missing = structuredClone(templated);
  missing.quote.termsSource = {
    kind: "template",
    templateKey: "missing-template",
    sourceUpdatedAt: settings.updatedAt!,
  };
  await check("missing template source refuses", () => denied(missing, 409));
  const stale = structuredClone(templated);
  stale.quote.termsSource = { kind: "template", templateKey: "arrival", sourceUpdatedAt: f.at(-1) };
  await check("stale template source refuses", () => denied(stale, 409));
  const edited = structuredClone(templated);
  edited.quote.terms = "Manually edited explicit terms";
  await check("edited body cannot claim exact template source", () => denied(edited, 409));
  edited.quote.termsSource = {
    kind: "manual",
    note: "Explicit manual edit based on prior reference",
  };
  await resolve(edited);
  const disabled = await f.p.updateGlobal({
    slug: "quote-template-settings",
    user: f.admin,
    data: { templates: templates.map((t) => ({ ...t, enabled: false })) },
  });
  templated.quote.termsSource = {
    kind: "template",
    templateKey: "arrival",
    sourceUpdatedAt: disabled.updatedAt!,
  };
  await check("disabled current template refuses", () => denied(templated, 409));
  await check("cost start boundary survives phase clock advancement", async () => {
    const now = Date.now();
    const cost = await assemblyCost(f, { validFrom: new Date(now + 90000).toISOString() });
    const body = structuredClone(base);
    body.expectedActorID = f.manager.id;
    body.quote.lines[0].costVersionID = cost.id;
    body.quote.lines[0].serviceWindow.startsAt = new Date(now + 60000).toISOString();
    body.quote.lines[0].serviceWindow.endsAt = new Date(now + 180000).toISOString();
    const find = f.p.find.bind(f.p);
    let advanced = false;
    f.p.find = (async (args: Parameters<typeof find>[0]) => {
      const row = await find(args);
      if (args.collection === "catalog-cost-versions" && !advanced) {
        advanced = true;
        mock.timers.enable({ apis: ["Date"], now: now + 120000 });
      }
      return row;
    }) as typeof find;
    try {
      await denied(body, 409, f.actors.get(f.manager.id)!);
      assert.equal(advanced, true);
    } finally {
      mock.timers.reset();
      f.p.find = find;
    }
  });
  await f.p.updateGlobal({
    slug: "public-company-settings",
    user: f.admin,
    data: { companyName: "Café Hua" },
  });
  const equivalent = "Cafe\ufe0f\u0301 Hua";
  assert.equal(equivalent.replace(/\ufe0f/g, "").normalize("NFC"), "Café Hua");
  const manual = structuredClone(base);
  manual.quote.lines[0].responsibility.undertaking = {
    kind: "manual",
    name: equivalent,
    basisRef: "basis",
    duty: "duty",
  };
  await check("re-normalized manual company alias refuses", () => denied(manual, 409));
  const provider = await assemblyProvider(f);
  await f.p.update({
    collection: "providers",
    id: provider.id,
    user: f.admin,
    data: { organisation: equivalent },
  });
  const third = structuredClone(base);
  third.quote.lines[0].responsibility.payee = {
    kind: "provider",
    id: provider.id,
    basisRef: "basis",
    duty: "duty",
  };
  third.quote.lines[0].paymentArrangement.kind = "pay-third-party";
  await check("re-normalized provider company alias refuses", () => denied(third, 409));
  await f.p.updateGlobal({
    slug: "public-company-settings",
    user: f.admin,
    data: { companyName: "Fictional verified HUA company" },
  });
  assert.deepEqual(failures, [], "all retained B06b Important review assertions must pass");
  const { quoteAssemblyTemplateRaces } = await import("./quote-assembly-template-races");
  await quoteAssemblyTemplateRaces(f, base, resolve, db);
}
