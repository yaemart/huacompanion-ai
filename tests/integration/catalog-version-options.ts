import assert from "node:assert/strict";
import pg from "pg";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { versionReadFixture } from "../helpers/version-read-fixture";
import { draftFixture } from "../helpers/capability-command-fixtures";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { catalogVersionCommand } from "../../src/server/catalog/pricing";
import { randomUUID } from "node:crypto";
import { catalogVersionOptions } from "../../src/server/catalog/pricing-options";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { versionDraft, versionRecord } from "../helpers/version-storage-fixtures";
import { validateVersionDraft } from "../../src/lib/catalog-pricing";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
assertCrmTarget(process.env.DATABASE_URL ?? "");
assert.equal(process.env.APP_ENV, "local");
assert.equal(process.env.HUA_CRM_ISOLATED, "true");
assert.equal(process.env.HUA_DEMO_SCHEMA_PUSH, "false");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let payload: Awaited<ReturnType<typeof import("payload").getPayload>> | undefined;
try {
  const { getPayload } = await import("payload");
  const p = (payload = await getPayload({
    config: (await import("../../src/payload.config")).default,
  }));
  const x = await versionReadFixture(p);
  const manager = x.actors.get(x.manager.id)!;
  const capability = await providerCapabilityCommand(p, manager, {
    action: "create",
    operationKey: randomUUID(),
    expectedActorID: x.manager.id,
    teamID: x.team.id,
    expectedRevision: 0,
    reason: "Fictional future service qualification",
    draft: {
      ...draftFixture(),
      productKey: "sh-arrival-assistance",
      actionCode: "arrival-checklist",
      staff: x.other.id,
      owner: x.manager.id,
      backup: null,
      validFrom: "2028-01-01T00:00:00.000Z",
      validUntil: "2028-02-01T00:00:00.000Z",
      reviewDueAt: "2028-01-20T00:00:00.000Z",
    },
  });
  await providerCapabilityCommand(p, manager, {
    action: "verify",
    operationKey: randomUUID(),
    expectedActorID: x.manager.id,
    teamID: x.team.id,
    id: capability.id,
    expectedRevision: capability.revision,
    reason: "Fictional qualification review",
  });
  const priceInput = { ...versionDraft("price", x.team.id) } as Record<string, unknown>;
  delete priceInput.kind;
  delete priceInput.scopeRevision;
  Object.assign(priceInput, {
    productKey: "sh-arrival-assistance",
    actionCode: "arrival-checklist",
    currency: "CNY",
    unit: "per-action",
    validFrom: "2028-01-01T00:00:00.000Z",
    validUntil: "2028-02-01T00:00:00.000Z",
    scopeSnapshot: {
      included: "Fictional checklist",
      excluded: "Fictional exclusions",
      materialsPolicyRef: "Fictional materials boundary",
      responseWindow: "Fictional response window",
      overage: "Fictional overage handling",
      deliverables: "Fictional checklist record",
    },
  });
  const data = normalizeVersionRecord("price", {
    ...versionRecord("price"),
    version: 102,
    owner: x.manager.id,
    definition: validateVersionDraft("price", priceInput, false),
  });
  const priceDraft = await p.create({
    collection: "catalog-price-versions",
    data,
    context: { versionStorageToken },
    depth: 0,
  });
  await p.update({
    collection: "catalog-price-versions",
    id: priceDraft.id,
    context: { versionStorageToken },
    data: { state: "review", revision: 2 },
  });
  await catalogVersionCommand(p, manager, {
    expectedActorID: x.manager.id,
    teamID: x.team.id,
    command: {
      action: "approve",
      kind: "price",
      operationKey: randomUUID(),
      target: priceDraft.id,
      expectedRevision: 2,
      reason: "Fictional approved demo price",
    },
  });
  const query = {
    expectedActorID: x.manager.id,
    teamID: x.team.id,
    productKey: "sh-arrival-assistance",
    actionCode: "arrival-checklist",
    currency: "CNY",
    unit: "per-action",
    city: "shanghai",
    language: "en",
    startsAt: "2028-01-03T08:00:00.000Z",
    endsAt: "2028-01-04T08:00:00.000Z",
  };
  const before = await databaseFingerprints(db);
  const result = await catalogVersionOptions(p, manager, query);
  assert.equal(result.price?.id, priceDraft.id);
  assert.equal(JSON.stringify(result).includes("COST_ONLY_SECRET"), false);
  assert.equal(JSON.stringify(result).includes("Fictional checked scope reference"), false);
  assert.equal("team" in result.price!, false);
  assert.deepEqual(await databaseFingerprints(db), before);
  const noCurrency = await catalogVersionOptions(p, manager, { ...query, currency: "USD" });
  assert.equal(noCurrency.price, null);
  const admin = x.actors.get(x.admin.id)!;
  assert.equal(
    (await catalogVersionOptions(p, admin, { ...query, expectedActorID: x.admin.id })).price?.id,
    priceDraft.id,
    "administrator reads only the explicitly requested team",
  );
  await assert.rejects(
    () =>
      catalogVersionOptions(p, x.actors.get(x.outsider.id)!, {
        ...query,
        expectedActorID: x.outsider.id,
      }),
    (error: unknown) => (error as { status?: number }).status === 404,
  );
  const noWindow = await catalogVersionOptions(p, manager, {
    ...query,
    startsAt: "2028-01-20T00:00:00.000Z",
    endsAt: "2028-01-21T00:00:00.000Z",
  });
  assert.equal(noWindow.price, null, "review deadline must cover the full service window");
  assert.deepEqual(await databaseFingerprints(db), before, "all option reads must be read-only");
  const secondCapability = await providerCapabilityCommand(p, manager, {
    action: "create",
    operationKey: randomUUID(),
    expectedActorID: x.manager.id,
    teamID: x.team.id,
    expectedRevision: 0,
    reason: "Fictional second future qualification",
    draft: {
      ...draftFixture(),
      productKey: "sh-arrival-assistance",
      actionCode: "arrival-checklist",
      staff: x.operator.id,
      owner: x.manager.id,
      backup: null,
      validFrom: "2028-01-01T00:00:00.000Z",
      validUntil: "2028-02-01T00:00:00.000Z",
      reviewDueAt: "2028-01-20T00:00:00.000Z",
    },
  });
  await providerCapabilityCommand(p, manager, {
    action: "verify",
    operationKey: randomUUID(),
    expectedActorID: x.manager.id,
    teamID: x.team.id,
    id: secondCapability.id,
    expectedRevision: secondCapability.revision,
    reason: "Fictional second qualification review",
  });
  const backupCapability = await providerCapabilityCommand(p, manager, {
    action: "create",
    operationKey: randomUUID(),
    expectedActorID: x.manager.id,
    teamID: x.team.id,
    expectedRevision: 0,
    reason: "Fictional primary with a backup",
    draft: {
      ...draftFixture(),
      productKey: "sh-arrival-assistance",
      actionCode: "arrival-checklist",
      staff: x.multi.id,
      owner: x.manager.id,
      backup: secondCapability.id,
      validFrom: "2028-01-01T00:00:00.000Z",
      validUntil: "2028-02-01T00:00:00.000Z",
      reviewDueAt: "2028-01-20T00:00:00.000Z",
    },
  });
  await providerCapabilityCommand(p, manager, {
    action: "verify",
    operationKey: randomUUID(),
    expectedActorID: x.manager.id,
    teamID: x.team.id,
    id: backupCapability.id,
    expectedRevision: backupCapability.revision,
    reason: "Fictional backup qualification review",
  });
  await p.update({
    collection: "staff",
    id: x.operator.id,
    user: x.admin,
    data: { team: x.foreign.id },
  });
  await assert.rejects(
    () => catalogVersionOptions(p, manager, query),
    (error: unknown) => (error as { status?: number }).status === 503,
    "a verified capability with a missing current team reference fails closed",
  );
  await p.update({
    collection: "staff",
    id: x.operator.id,
    user: x.admin,
    data: { team: x.team.id },
  });
  const pausedPrimary = await providerCapabilityCommand(p, manager, {
    action: "pause",
    operationKey: randomUUID(),
    expectedActorID: x.manager.id,
    teamID: x.team.id,
    id: capability.id,
    expectedRevision: capability.revision + 1,
    reason: "Fictional pause boundary",
  });
  assert.equal(pausedPrimary.revision, capability.revision + 2);
  assert.equal(
    (await catalogVersionOptions(p, manager, query)).price?.id,
    priceDraft.id,
    "the other capability and its verified backup still qualify",
  );
  await p.update({
    collection: "provider-capabilities",
    id: secondCapability.id,
    context: { capabilityWriteToken },
    data: {
      validUntil: "2028-01-04T00:00:00.000Z",
      revision: secondCapability.revision + 2,
    },
  });
  assert.equal(
    (await catalogVersionOptions(p, manager, query)).price,
    null,
    "a configured backup must cover the complete service window",
  );
  await p.update({
    collection: "provider-capabilities",
    id: secondCapability.id,
    context: { capabilityWriteToken },
    data: {
      validUntil: "2028-02-01T00:00:00.000Z",
      revision: secondCapability.revision + 3,
    },
  });
  assert.equal((await catalogVersionOptions(p, manager, query)).price?.id, priceDraft.id);
  const retired = await catalogVersionCommand(p, manager, {
    expectedActorID: x.manager.id,
    teamID: x.team.id,
    command: {
      action: "retire",
      kind: "price",
      operationKey: randomUUID(),
      target: priceDraft.id,
      expectedRevision: 3,
      reason: "Fictional retirement",
    },
  });
  assert.ok(retired.revision > 0);
  assert.equal((await catalogVersionOptions(p, manager, query)).price, null);
  await assert.rejects(
    () => catalogVersionOptions(p, admin, { ...query, expectedActorID: x.manager.id }),
    (error: unknown) => (error as { status?: number }).status === 403,
  );
  console.log(
    "PASS catalog version options random PG eligibility, full-window, retirement, privacy and read-only fingerprints",
  );
} finally {
  await payload?.destroy();
  await db.end();
}
process.exit(0);
