import * as decisions from "../../src/migrations/20261217_080000_delivery_decisions";
import * as execution from "../../src/migrations/20261217_060000_delivery_execution";
import {
  up as evidenceUp,
  down as evidenceDown,
} from "../../src/migrations/20261209_140000_quote_v3_evidence";
import { up as lifecycleReasonUp } from "../../src/migrations/20261212_040000_quote_v3_lifecycle_reasons";
import * as deliveryResources from "../../src/migrations/20261216_210000_delivery_resources";
import {
  up as costStorageUp,
  down as costStorageDown,
} from "../../src/migrations/20261209_110000_quote_v3_cost_storage";
import {
  up as quoteStorageUp,
  down as quoteStorageDown,
} from "../../src/migrations/20261209_080026_quote_v3_public_storage";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import pg from "pg";
import type { MigrateUpArgs } from "@payloadcms/db-postgres";
import type { ServiceQuote } from "../../payload-types";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { capabilityFixture } from "../helpers/capability-fixtures";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { capabilityUsable, normalizeCapability } from "../../src/lib/provider-capabilities";
import { quoteReviewProof } from "../../src/server/business/quote-review";
import { quoteLinesView } from "../../src/lib/quote-lines";
import { reviewProvider } from "../../src/server/provider-review";

assertCrmTarget(process.env.DATABASE_URL ?? "");
assert.equal(process.env.APP_ENV, "local");
assert.equal(process.env.HUA_CRM_ISOLATED, "true");
assert.equal(process.env.HUA_DEMO_SCHEMA_PUSH, "false");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let payload: Awaited<ReturnType<typeof import("payload").getPayload>> | undefined;
try {
  assert.ok(
    (await db.query("SELECT to_regclass('public.provider_capabilities') AS name")).rows[0].name,
    "capability migration must create the hidden table",
  );
  const { up, down } = await import("../../src/migrations/20261204_120000_provider_capabilities");
  const versions = await import("../../src/migrations/20261205_090000_catalog_versions");
  const operations = await import("../../src/migrations/20261204_150000_capability_operations");
  const { capabilityWriteToken } = await import("../../src/cms/catalog-pricing/capabilities");
  const { getPayload } = await import("payload");
  const p = (payload = await getPayload({
    config: (await import("../../src/payload.config")).default,
  }));
  const args = { db: { execute: (sql: string) => db.query(sql) } } as unknown as MigrateUpArgs;
  const password = randomUUID();
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Capability admin fixture",
      email: `${randomUUID()}@example.invalid`,
      password,
      role: "admin",
      active: true,
    },
  });
  const team = await p.create({ collection: "teams", data: { name: "Capability synthetic team" } });
  const foreign = await p.create({
    collection: "teams",
    data: { name: "Capability foreign team" },
  });
  const staff = [];
  for (const role of ["manager", "operations", "editor", "reviewer"] as const)
    staff.push(
      await p.create({
        collection: "staff",
        user: admin,
        data: {
          name: "Fictional " + role,
          email: `${randomUUID()}@example.invalid`,
          password,
          role,
          active: true,
          team: team.id,
        },
      }),
    );
  const owner = staff[1];
  const inquiry = await p.create({
    collection: "inquiries",
    user: admin,
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Fictional legacy",
      email: "legacy@example.invalid",
      city: "Shanghai",
      categories: ["arrival"],
      team: team.id,
      owner: owner.id,
      status: "new",
    },
  });
  const service = await p.create({
    collection: "service-cases",
    data: { inquiry: inquiry.id, title: "Old case", stage: "accepted", revision: 1 },
  });
  const quotes: ServiceQuote[] = [];
  for (const modern of [false, true])
    quotes.push(
      await p.create({
        collection: "service-quotes",
        data: {
          serviceCase: service.id,
          dedupe: randomUUID(),
          revision: modern ? 2 : 1,
          status: "accepted",
          title: "Old quote",
          scope: "Old scope",
          included: "Old included",
          excluded: "Old excluded",
          terms: "Old terms",
          currency: "CNY",
          lines: [
            {
              label: "Old fee",
              quantity: 1,
              unitMinor: 123,
              ...(modern
                ? { lineId: randomUUID(), mode: "managed", serviceName: "Fictional" }
                : {}),
            },
          ],
          ...(modern ? { lineFormat: 2 } : {}),
          totalMinor: 123,
          expiresAt: "2027-01-01T00:00:00Z",
          createdBy: admin.id,
        },
      }),
    );
  const proofs = quotes.map(quoteReviewProof);
  const legacy = (await databaseFingerprints(db)).filter(
    (v) => v.table !== "provider_capabilities",
  );
  const events = await import("../../src/migrations/20261205_110000_catalog_version_events");
  await decisions.down(args);
  await execution.down(args);
  await deliveryResources.down(args);
  await evidenceDown(args);
  await costStorageDown(args);
  await quoteStorageDown(args);
  await events.down(args);
  await versions.down(args);
  await operations.down(args);
  await down(args);
  await up(args);
  await down(args);
  await up(args);
  await operations.up(args);
  await versions.up(args);
  await events.up(args);
  await quoteStorageUp(args);
  await costStorageUp(args);
  await evidenceUp(args);
  await lifecycleReasonUp(args);
  await deliveryResources.up(args);
  await execution.up(args);
  await decisions.up(args);
  assert.deepEqual(await databaseFingerprints(db, legacy), legacy, "DDL preserves existing rows");
  for (let i = 0; i < quotes.length; i++) {
    const value: ServiceQuote = await p.findByID({
      collection: "service-quotes",
      id: quotes[i].id,
      depth: 0,
    });
    assert.deepEqual(quoteReviewProof(value), proofs[i]);
    assert.equal(quoteLinesView(value.lines, value.lineFormat)[0].unitMinor, 123);
  }
  const definition = normalizeCapability({
    ...capabilityFixture(),
    team: team.id,
    staff: owner.id,
    owner: owner.id,
    checkedBy: admin.id,
    backup: null,
  });
  const data = { ...definition, revision: 1 };
  const beforeCreate = await databaseFingerprints(db);
  for (const user of [undefined, admin, ...staff, { ...admin, team: foreign.id }]) {
    for (const read of [
      () => p.find({ collection: "provider-capabilities", user, overrideAccess: false }),
      () => p.count({ collection: "provider-capabilities", user, overrideAccess: false }),
      () => p.create({ collection: "provider-capabilities", user, overrideAccess: false, data }),
    ])
      await assert.rejects(read, (e: unknown) => (e as { status: number }).status === 403);
  }
  await assert.rejects(
    () => p.create({ collection: "provider-capabilities", data }),
    (e: unknown) => (e as { status: number }).status === 503,
  );
  await assert.rejects(() =>
    p.create({
      collection: "provider-capabilities",
      data,
      context: { capabilityWriteToken: "fake" },
    }),
  );
  const context = { capabilityWriteToken };
  await assert.rejects(() =>
    p.create({
      collection: "provider-capabilities",
      data: { ...data, checkedAt: "2026-12-01T00:00:00.999900Z" },
      context,
    }),
  );
  assert.deepEqual(await databaseFingerprints(db), beforeCreate, "refused creates write nothing");
  const record = await p.create({ collection: "provider-capabilities", data, context });
  const loaded = await p.findByID({ collection: "provider-capabilities", id: record.id, depth: 0 });
  const projected = Object.fromEntries(
    Object.keys(definition).map((key) => [key, loaded[key as keyof typeof loaded]]),
  );
  assert.deepEqual(normalizeCapability(projected), definition, "database round-trip is canonical");
  const candidate = {
    id: record.id,
    definition: projected,
    subject: { kind: "staff", id: owner.id, team: team.id, active: true },
    owner: { id: owner.id, team: team.id, active: true },
  };
  const request = {
    productKey: definition.productKey,
    actionCode: definition.actionCode,
    city: "shanghai",
    language: "en",
    now: "2026-12-04T00:00Z",
    startsAt: "2026-12-05T00:00Z",
    endsAt: "2026-12-05T01:00Z",
    requireBackup: false,
  };
  assert.equal(capabilityUsable(candidate, request).eligible, true);
  assert.equal(
    capabilityUsable({ ...candidate, subject: { ...candidate.subject, active: false } }, request)
      .eligible,
    false,
  );
  assert.equal(
    capabilityUsable({ ...candidate, owner: { ...candidate.owner, team: foreign.id } }, request)
      .eligible,
    false,
  );
  const provider = await p.create({
    collection: "providers",
    user: admin,
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      organisation: "Fictional capability provider",
      name: "Fictional contact",
      email: "capability@example.invalid",
      phone: "000",
      city: "Shanghai",
      languages: "English",
      capabilities: "Fictional checked scope",
      categories: ["business"],
      team: team.id,
      owner: owner.id,
      publicApproved: false,
      status: "applied",
    },
  });
  const reviewed = await reviewProvider(p, admin, {
    id: provider.id,
    status: "verified",
    reason: "Fictional local qualification fixture",
    key: randomUUID(),
    updatedAt: provider.updatedAt,
  });
  const providerRecord = await p.create({
    collection: "provider-capabilities",
    data: { ...data, subjectType: "provider", staff: null, provider: provider.id },
    context,
  });
  const liveProvider = () => p.findByID({ collection: "providers", id: provider.id, depth: 0 });
  const providerCandidate = {
    ...candidate,
    id: providerRecord.id,
    definition: { ...definition, subjectType: "provider", staff: null, provider: provider.id },
    subject: { kind: "provider", ...(await liveProvider()) },
  };
  assert.equal(providerCandidate.subject.publicApproved, false);
  assert.equal(capabilityUsable(providerCandidate, request).eligible, true);
  await reviewProvider(p, admin, {
    id: provider.id,
    status: "paused",
    reason: "Fictional local pause",
    key: randomUUID(),
    updatedAt: reviewed.updatedAt,
  });
  assert.equal(
    capabilityUsable(
      { ...providerCandidate, subject: { kind: "provider", ...(await liveProvider()) } },
      request,
    ).eligible,
    false,
  );
  const foreignKeys = (
    await db.query(
      "SELECT confdeltype FROM pg_constraint WHERE conrelid='provider_capabilities'::regclass AND contype='f'",
    )
  ).rows;
  assert.equal(foreignKeys.length, 6);
  assert.ok(foreignKeys.every((row) => row.confdeltype === "r"));
  const beforeDenied = await databaseFingerprints(db);
  for (const user of [undefined, admin, ...staff]) {
    for (const op of [
      () =>
        p.findByID({
          collection: "provider-capabilities",
          id: record.id,
          user,
          overrideAccess: false,
          depth: 2,
        }),
      () =>
        p.update({
          collection: "provider-capabilities",
          id: record.id,
          user,
          overrideAccess: false,
          data: { accepting: "paused" },
        }),
      () =>
        p.delete({
          collection: "provider-capabilities",
          id: record.id,
          user,
          overrideAccess: false,
        }),
    ])
      await assert.rejects(op, (e: unknown) => (e as { status: number }).status === 403);
  }
  await assert.rejects(() =>
    p.update({ collection: "provider-capabilities", id: record.id, data: { accepting: "paused" } }),
  );
  await assert.rejects(() =>
    p.delete({ collection: "provider-capabilities", id: record.id, context }),
  );
  assert.deepEqual(await databaseFingerprints(db), beforeDenied, "refused updates write nothing");
  const rejectSQL = async (assignment: string) => {
    await db.query("BEGIN");
    try {
      await assert.rejects(
        () => db.query(`UPDATE provider_capabilities SET ${assignment} WHERE id=$1`, [record.id]),
        (e: unknown) => (e as { code: string }).code === "23514",
      );
    } finally {
      await db.query("ROLLBACK");
    }
  };
  for (const sql of [
    "staff_id=NULL",
    "provider_id=" + provider.id,
    "revision=1.5",
    "revision=0",
    "city='beijing'",
    'languages=\'["en","en"]\'::jsonb',
    "languages='[\"invalid\"]'::jsonb",
    "action_code='rental-needs'",
    "checked_by_id=NULL",
    "qualification_basis=NULL",
    "valid_until=valid_from",
    "checked_at='infinity'",
    "review_due_at=checked_at",
    "backup_id=id",
  ])
    await rejectSQL(sql);
  const beforeDown = await databaseFingerprints(db);
  await assert.rejects(() => down(args), /Preserve capability history/);
  assert.deepEqual(await databaseFingerprints(db), beforeDown);
  execFileSync(process.execPath, ["node_modules/payload/bin.js", "migrate"], {
    env: { ...process.env, APP_ENV: "migration-test" },
    stdio: "pipe",
    timeout: 120000,
  });
  assert.deepEqual(
    await databaseFingerprints(db),
    beforeDown,
    "repeat migration runner does not rewrite rows",
  );
  console.log(
    "PASS capability PG15 migration, legacy fingerprints, closed access, strict constraints and canonical round-trip",
  );
} finally {
  await payload?.destroy();
  await db.end();
}
process.exit(0);
