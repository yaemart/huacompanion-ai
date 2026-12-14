import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { getPayload } from "payload";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { verifyCatalogDatabaseMarker } from "../helpers/catalog-maintenance-marker";
import { catalogMaintenanceBrowser } from "../helpers/catalog-maintenance-browser";

assertCrmTarget(process.env.DATABASE_URL ?? "");
const base = "http://127.0.0.1:3201";
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
const pool = (p.db as unknown as PostgresAdapter).pool;
const password = `Fictional-${randomUUID()}!`;
const admin = await pool.query("SELECT current_user");
assert.equal(admin.rows[0].current_user, "crm_owner");
const adminStaff = await p.create({
  collection: "staff",
  context: { allowLocalStaffSetup: true },
  data: {
    name: "Catalog HTTP fixture admin",
    email: `${randomUUID()}@example.invalid`,
    password,
    role: "admin",
    active: true,
  },
});
const team = await p.create({ collection: "teams", data: { name: "Catalog HTTP virtual team" } });
const managerStaff = await p.create({
  collection: "staff",
  req: { user: { ...adminStaff, collection: "staff" } },
  data: {
    name: "Catalog HTTP virtual manager",
    email: `${randomUUID()}@example.invalid`,
    password,
    role: "manager",
    team: team.id,
  },
});
const operatorStaff = await p.create({
  collection: "staff",
  req: { user: { ...adminStaff, collection: "staff" } },
  data: {
    name: "Catalog HTTP virtual operator",
    email: `${randomUUID()}@example.invalid`,
    password,
    role: "operations",
    team: team.id,
  },
});
const otherTeam = await p.create({
  collection: "teams",
  data: { name: "Catalog HTTP other virtual team" },
});
const otherManager = await p.create({
  collection: "staff",
  req: { user: { ...adminStaff, collection: "staff" } },
  data: {
    name: "Catalog HTTP other manager",
    email: `${randomUUID()}@example.invalid`,
    password,
    role: "manager",
    team: otherTeam.id,
  },
});
const email = managerStaff.email;
const probe = createServer();
await new Promise<void>((resolve, reject) => {
  probe.once("error", reject);
  probe.listen(3201, "127.0.0.1", resolve);
});
await new Promise<void>((resolve) => probe.close(() => resolve()));
const startServer = (gate: "true" | "false") =>
  spawn(
    process.execPath,
    [
      ...(gate === "true" ? ["--import", "./tests/helpers/catalog-version-response-loss.mjs"] : []),
      "node_modules/next/dist/bin/next",
      "start",
      "--hostname",
      "127.0.0.1",
      "--port",
      "3201",
    ],
    {
      env: { ...process.env, HUA_CATALOG_MAINTENANCE_ACCEPTANCE: gate },
      stdio: "inherit",
    },
  );
const waitReady = async (child: ReturnType<typeof spawn>) => {
  const deadline = Date.now() + 90000;
  while (Date.now() < deadline) {
    if (child.exitCode !== null) throw Error("Next HTTP fixture exited early");
    const response = await fetch(`${base}/api/business/catalog-versions`).catch(() => undefined);
    if (response?.status === 401 || response?.status === 403) return;
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw Error("Next HTTP fixture did not become ready");
};
const stopServer = async (child: ReturnType<typeof spawn>) => {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const exited = new Promise<void>((resolve) => child.once("exit", () => resolve()));
  if (child.exitCode !== null || child.signalCode !== null) return;
  child.kill("SIGTERM");
  await exited;
};
const login = async (address: string) => {
  const response = await fetch(`${base}/api/staff/login`, {
    method: "POST",
    headers: { "Content-Type": "application/json", origin: base },
    body: JSON.stringify({ email: address, password }),
  });
  assert.equal(response.status, 200);
  const session = await response.json();
  return { authorization: `JWT ${session.token}` };
};
let activeChild: ReturnType<typeof spawn> | undefined = startServer("false");
try {
  await waitReady(activeChild);
  const managerHeaders = await login(email);
  const adminHeaders = await login(adminStaff.email);
  const beforeClosedWrite = await databaseFingerprints(pool);
  for (const headers of [undefined, managerHeaders, adminHeaders]) {
    const closedResponse = await fetch(`${base}/api/business/catalog-versions`, {
      method: "POST",
      headers: { ...headers, origin: base, "content-type": "application/json" },
      body: JSON.stringify({ arbitrary: "input" }),
    });
    assert.equal(closedResponse.status, 503);
    assert.match(closedResponse.headers.get("cache-control") ?? "", /no-store/);
    assert.deepEqual(await closedResponse.json(), { error: "目录版本维护暂未开放" });
  }
  for (const closedRequest of [
    {
      headers: { origin: "https://other.example.invalid", "content-type": "application/json" },
      body: JSON.stringify({ arbitrary: "input" }),
    },
    {
      headers: { origin: base, "content-type": "application/json" },
      body: "{",
    },
    {
      headers: { origin: base, "content-type": "application/json" },
      body: "x".repeat(262145),
    },
  ]) {
    const closedResponse = await fetch(`${base}/api/business/catalog-versions`, {
      method: "POST",
      headers: closedRequest.headers,
      body: closedRequest.body,
    });
    assert.equal(closedResponse.status, 503);
    assert.match(closedResponse.headers.get("cache-control") ?? "", /no-store/);
    assert.deepEqual(await closedResponse.json(), { error: "目录版本维护暂未开放" });
  }
  assert.deepEqual(await databaseFingerprints(pool), beforeClosedWrite);
  await stopServer(activeChild);
  activeChild = undefined;

  activeChild = startServer("true");
  await waitReady(activeChild);
  const headers = managerHeaders;
  const query = `expectedActorID=${managerStaff.id}&teamID=${team.id}&kind=price`;
  const listing = await fetch(`${base}/api/business/catalog-versions?${query}`, { headers });
  assert.equal(listing.status, 200);
  assert.match(listing.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual((await listing.json()).docs, []);
  const duplicateQuery = await fetch(`${base}/api/business/catalog-versions?${query}&kind=cost`, {
    headers,
  });
  assert.equal(duplicateQuery.status, 400);
  const crossTeam = await fetch(
    `${base}/api/business/catalog-versions?expectedActorID=${otherManager.id}&teamID=${team.id}&kind=price`,
    { headers: await login(otherManager.email) },
  );
  assert.equal(crossTeam.status, 404);
  const operatorPrice = await fetch(`${base}/api/business/catalog-versions?${query}`, {
    headers: await login(operatorStaff.email),
  });
  assert.equal(operatorPrice.status, 403);
  const operatorCost = await fetch(
    `${base}/api/business/catalog-versions?expectedActorID=${operatorStaff.id}&teamID=${team.id}&kind=cost`,
    { headers: await login(operatorStaff.email) },
  );
  assert.equal(operatorCost.status, 403);
  const operationKey = randomUUID();
  const body = {
    expectedActorID: managerStaff.id,
    teamID: team.id,
    command: {
      kind: "price",
      action: "create-draft",
      operationKey,
      expectedRevision: 0,
      reason: "虚构HTTP验收空白草稿",
      draft: {
        productKey: "sh-arrival-assistance",
        actionCode: "arrival-checklist",
        teamID: team.id,
        currency: "CNY",
        unit: "per-action",
        validFrom: null,
        validUntil: null,
        priceMode: null,
        baseMinor: null,
        taxNote: null,
        priceConditions: null,
        scopeSnapshot: {
          included: null,
          excluded: null,
          materialsPolicyRef: null,
          responseWindow: null,
          overage: null,
          deliverables: null,
        },
      },
    },
  };
  const send = () =>
    fetch(`${base}/api/business/catalog-versions`, {
      method: "POST",
      headers: { ...headers, origin: base, "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  await verifyCatalogDatabaseMarker(p, base, headers, body);
  mkdirSync(".local/crm-a2", { recursive: true });
  const lostResponseFlag = ".local/crm-a2/drop-catalog-version-response";
  writeFileSync(lostResponseFlag, "drop once", { mode: 0o600 });
  await assert.rejects(async () => (await send()).json(), TypeError);
  assert.equal(existsSync(lostResponseFlag), false);
  const replay = await send();
  assert.equal(replay.status, 200);
  const receipt = await replay.json();
  assert.equal(receipt.operationKey, operationKey);
  assert.equal(receipt.state, "draft");
  assert.equal(receipt.replayed, true);
  const eventCount = await pool.query(
    "SELECT count(*)::int AS count FROM catalog_version_events WHERE operation_key = $1",
    [operationKey],
  );
  assert.equal(eventCount.rows[0].count, 1);
  const listedDraft = await fetch(`${base}/api/business/catalog-versions?${query}`, { headers });
  const draft = (await listedDraft.json()).docs[0];
  const reviseBody = {
    ...body,
    command: {
      ...body.command,
      action: "revise-draft",
      operationKey: randomUUID(),
      expectedRevision: 1,
      target: receipt.id,
      reason: "虚构测试修订金额字段",
      draft: { ...body.command.draft, baseMinor: 12345 },
    },
  };
  assert.equal(draft.definition.baseMinor, null);
  const revise = () =>
    fetch(`${base}/api/business/catalog-versions`, {
      method: "POST",
      headers: { ...headers, origin: base, "content-type": "application/json" },
      body: JSON.stringify(reviseBody),
    });
  const revised = await revise();
  assert.equal(revised.status, 200);
  const revisedReceipt = await revised.json();
  assert.equal(revisedReceipt.revision, 2);
  const revisedReplay = await revise();
  assert.deepEqual(await revisedReplay.json(), { ...revisedReceipt, replayed: true });
  const incompleteSubmit = await fetch(`${base}/api/business/catalog-versions`, {
    method: "POST",
    headers: { ...headers, origin: base, "content-type": "application/json" },
    body: JSON.stringify({
      expectedActorID: managerStaff.id,
      teamID: team.id,
      command: {
        kind: "price",
        action: "submit",
        operationKey: randomUUID(),
        expectedRevision: 2,
        target: receipt.id,
        reason: "禁止未填完整事实的草稿送审",
      },
    }),
  });
  assert.equal(incompleteSubmit.status, 409);
  const otherTeamPrice = await fetch(`${base}/api/business/catalog-versions`, {
    method: "POST",
    headers: { ...adminHeaders, origin: base, "content-type": "application/json" },
    body: JSON.stringify({
      expectedActorID: adminStaff.id,
      teamID: otherTeam.id,
      command: {
        kind: "price",
        action: "create-draft",
        operationKey: randomUUID(),
        expectedRevision: 0,
        reason: "虚构跨团队迟到响应测试记录",
        draft: {
          productKey: "sh-arrival-assistance",
          actionCode: "arrival-checklist",
          teamID: otherTeam.id,
          currency: "AED",
          unit: "per-hour",
          validFrom: null,
          validUntil: null,
          priceMode: null,
          baseMinor: null,
          taxNote: null,
          priceConditions: null,
          scopeSnapshot: {
            included: null,
            excluded: null,
            materialsPolicyRef: null,
            responseWindow: null,
            overage: null,
            deliverables: null,
          },
        },
      },
    }),
  });
  assert.equal(otherTeamPrice.status, 200);
  await catalogMaintenanceBrowser(
    base,
    headers,
    adminHeaders,
    adminStaff.id,
    team.id,
    otherTeam.id,
  );
  await p.update({
    collection: "staff",
    id: managerStaff.id,
    user: adminStaff,
    data: { active: false },
  });
  const inactiveRead = await fetch(`${base}/api/business/catalog-versions?${query}`, {
    headers,
  });
  assert.ok([401, 403].includes(inactiveRead.status));
  console.log("Catalog pricing HTTP access, draft revision, role scope and replay passed.");
} finally {
  if (activeChild?.exitCode === null) await stopServer(activeChild);
  await p.destroy();
}
process.exit(0);
