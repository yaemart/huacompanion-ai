import assert from "node:assert/strict";
import pg from "pg";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { versionReadFixture } from "../helpers/version-read-fixture";
import { databaseFingerprints } from "../helpers/database-fingerprints";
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
  const { catalogVersionRead: read } = await import("../../src/server/catalog/pricing-read");
  const x = await versionReadFixture(p);
  const actor = (s = x.manager) => x.actors.get(s.id) ?? { ...s, collection: "staff" as const };
  const query = (kind = "price", s = x.manager) => ({
    expectedActorID: s.id,
    teamID: x.team.id,
    kind,
  });
  const denied = async (run: () => Promise<unknown>, status: number) => {
    const before = await databaseFingerprints(db);
    await assert.rejects(run, (e: unknown) => (e as { status: number }).status === status);
    assert.deepEqual(await databaseFingerprints(db), before);
  };
  const before = await databaseFingerprints(db);
  const first = await read(p, actor(), query());
  assert.equal(first.totalDocs, 101);
  assert.equal(first.page, 1);
  assert.equal(first.hasNextPage, true);
  assert.deepEqual(
    first.docs.map((d) => d.id),
    x.prices.slice(0, 20).map((d) => d.id),
  );
  assert.deepEqual(
    first.docs.slice(0, 4).map((d) => d.state),
    ["retired", "effective", "review", "draft"],
  );
  assert.equal(first.docs[0].creatorID, x.outsider.id);
  assert.equal(JSON.stringify(first).includes("COST_ONLY_SECRET"), false);
  assert.equal(JSON.stringify(first).includes("@example.invalid"), false);
  assert.equal("usable" in first.docs[1], false);
  const last = await read(p, actor(), { ...query(), page: 6 });
  assert.equal(last.totalDocs, 101);
  assert.equal(last.hasNextPage, false);
  assert.deepEqual(
    last.docs.map((d) => d.id),
    [x.prices[100].id],
  );
  const empty = await read(p, actor(), { ...query(), page: 100000, limit: 50 });
  assert.equal(empty.docs.length, 0);
  assert.equal(empty.totalDocs, 101);
  assert.equal(empty.hasNextPage, false);
  const cost = await read(p, actor(), { ...query("cost"), limit: 50 });
  assert.equal(cost.totalDocs, 51);
  assert.equal(cost.docs.length, 50);
  assert.equal(cost.hasNextPage, true);
  assert.equal(cost.docs[0].definition.kind, "cost");
  assert.equal(cost.docs[0].definition.subjectType, null);
  assert.equal(cost.docs[0].definition.subjectID, x.operator.id);
  const finalCost = await read(p, actor(), { ...query("cost"), page: 2, limit: 50 });
  assert.deepEqual(
    finalCost.docs.map((d) => d.id),
    [x.costs[50].id],
  );
  assert.equal(finalCost.hasNextPage, false);
  assert.equal((await read(p, actor(x.admin), query("price", x.admin))).totalDocs, 101);
  assert.equal(
    (await read(p, actor(x.admin), { ...query("price", x.admin), teamID: 2147483647 })).totalDocs,
    0,
  );
  assert.equal((await read(p, actor(x.multi), query("cost", x.multi))).totalDocs, 51);
  assert.deepEqual(
    await databaseFingerprints(db),
    before,
    "all maintenance reads have zero writes",
  );
  await denied(() => read(p, { ...actor() }, query()), 401);
  await denied(() => read(p, JSON.parse(JSON.stringify(actor())), query("cost")), 401);
  for (const s of [x.operator]) await denied(() => read(p, actor(s), query("cost", s)), 403);
  for (const s of [x.editor, x.reviewer])
    await denied(() => read(p, actor(s), query("cost", s)), 401);
  await denied(
    () => read(p, { ...actor(x.admin), collection: "customers" }, query("price", x.admin)),
    403,
  );
  await denied(() => read(p, actor(x.outsider), query("price", x.outsider)), 404);
  await denied(() => read(p, actor(x.admin), query()), 403);
  await denied(() => read(p, actor(), { ...query(), includeCost: true }), 400);
  await p.update({
    collection: "staff",
    id: x.multi.id,
    user: x.admin,
    data: { additionalRoles: [] },
  });
  await denied(() => read(p, actor(x.multi), query("cost", x.multi)), 401);
  await p.update({
    collection: "staff",
    id: x.operator.id,
    user: x.admin,
    data: { active: false },
  });
  assert.equal(
    (await read(p, actor(), query("cost"))).totalDocs,
    51,
    "paused candidate remains a preparation record",
  );
  await p.update({
    collection: "staff",
    id: x.operator.id,
    user: x.admin,
    data: { team: x.foreign.id, active: true },
  });
  const moved = await read(p, actor(), query("cost"));
  assert.equal(
    moved.totalDocs,
    50,
    "typed staff moved out; untyped legacy numeric ID stays unresolved",
  );
  assert.equal(
    moved.docs.some((d) => d.id === x.costs[1].id),
    false,
  );
  assert.equal(
    moved.docs.some((d) => d.id === x.costs[0].id),
    true,
  );
  await p.update({
    collection: "providers",
    id: x.provider.id,
    user: x.admin,
    data: { team: x.foreign.id, owner: x.foreignOperator.id },
  });
  assert.equal((await read(p, actor(), query("cost"))).totalDocs, 49);
  await p.update({
    collection: "staff",
    id: x.operator.id,
    user: x.admin,
    data: { team: x.team.id },
  });
  await p.update({
    collection: "providers",
    id: x.provider.id,
    user: x.admin,
    data: { team: x.team.id, owner: x.operator.id },
  });
  await (await import("../helpers/version-read-faults")).versionReadFaults(p, db, x);
  await (await import("../helpers/version-read-races")).versionReadRaces(p, db, x);
  console.log(
    "PASS catalog maintenance real PG independent101/51 pages, canonical DTO/privacy/current reference counts, roles and readonly fingerprints",
  );
} finally {
  await payload?.destroy();
  await db.end();
}
process.exit(0);
