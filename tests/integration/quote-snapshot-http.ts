import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, writeFileSync } from "node:fs";
import pg from "pg";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";
import {
  acceptanceBase,
  acceptancePost,
  acceptanceServer,
} from "../helpers/customer-acceptance-server";
import { databaseFingerprints } from "../helpers/database-fingerprints";

await quoteCommandPreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
const staffPath = "/api/business/quotes-v3";
const customerPath = "/api/business/customer/quote-v3";
type Auth = Record<string, string>;
async function json(request: Promise<Response>, status = 200) {
  const response = await request;
  assert.equal(response.status, status);
  assert.match(response.headers.get("cache-control") ?? "", /no-store/);
  return response.json();
}
const get = (path: string, auth: Auth = {}) => fetch(acceptanceBase + path, { headers: auth });
async function lostAndRestart(
  server: Awaited<ReturnType<typeof acceptanceServer>>,
  path: string,
  original: string,
  auth: Auth,
) {
  const oldPid = server.processID();
  writeFileSync(".local/d4c-drop-response.json", JSON.stringify({ path }), { mode: 0o600 });
  await assert.rejects(async () => {
    const response = await acceptancePost(path, original, auth);
    await response.json();
  }, TypeError);
  assert.equal(
    existsSync(".local/d4c-drop-response.json"),
    false,
    "a committed 200 response consumed the flag",
  );
  const before = await databaseFingerprints(db);
  await server.restart();
  assert.notEqual(server.processID(), oldPid);
  const replay = await json(acceptancePost(path, original, auth));
  assert.equal(replay.duplicate, true);
  assert.deepEqual(await databaseFingerprints(db), before);
  return replay;
}
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  const { quoteCommandFixture } = await import("../helpers/quote-command-fixture");
  const { assemblyCost, assemblyProvider } = await import("../helpers/quote-assembly-fixture");
  const { businessGrant } = await import("../helpers/customer-business-fixture");
  const { customerHash } = await import("../../src/lib/customer");
  const f = await quoteCommandFixture(p);
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const cost = await assemblyCost(f);
  // Exercise English fallback on an enabled Arabic route in this isolated Next process.
  process.env.SITE_LOCALES = "en,zh,ar";
  server = await acceptanceServer();
  await server.restart();
  async function login(email: string) {
    const r = await acceptancePost("/api/staff/login", { email, password: f.password });
    assert.equal(r.status, 200);
    return { authorization: "JWT " + (await r.json()).token };
  }
  const operator = await login(f.operator.email);
  const manager = await login(f.manager.email);
  const admin = await login(f.admin.email);
  const email = randomUUID() + "@example.invalid";
  const token = randomBytes(32).toString("hex"),
    handle = randomBytes(32).toString("hex");
  await p.create({
    collection: "customer-challenges",
    data: {
      email,
      handle,
      tokenHash: customerHash(token),
      expiresAt: f.at(1),
      attempts: 0,
    },
  });
  const verified = await acceptancePost("/api/customer", { action: "verify", token, handle });
  assert.equal(verified.status, 200);
  const customer = { cookie: verified.headers.get("set-cookie")!.split(";")[0] };
  const account = (
    await p.find({ collection: "customer-accounts", where: { email: { equals: email } } })
  ).docs[0];
  for (const cap of ["view", "confirm-quote"] as const)
    await businessGrant(p, f.admin, account.id, "service-case", f.own.c.id, cap);
  const qs = (fields: Record<string, string | number>) =>
    "?" + new URLSearchParams(Object.entries(fields).map(([k, v]) => [k, String(v)])).toString();
  const options = (fields = {}) => staffPath + qs({ resource: "options", ...f.query, ...fields });
  const costOptions = (actor: number) =>
    options({
      resource: "cost-options",
      expectedActorID: actor,
      fulfillment: "direct",
      capabilityID: f.capability.id,
    });
  const otherRun = randomBytes(16).toString("hex");
  for (const [name, env] of [
    ["disabled", { HUA_QUOTE_SNAPSHOT_ACCEPTANCE: "false" }],
    [
      "different actual DB marker",
      { HUA_QUOTE_SNAPSHOT_RUN_ID: otherRun, HUA_CRM_RESTORE_RUN_ID: otherRun },
    ],
  ] as const) {
    await server.restart(env);
    const before = await databaseFingerprints(db);
    const list =
      "/api/business/customer" +
      qs({ resource: "quotes", caseID: f.own.c.id, expectedCustomerID: account.id });
    const closedOffer = await get(list, { ...customer, "X-Quote-Confirmation-Session": "offer" });
    assert.equal(closedOffer.status, 200);
    assert.equal((await closedOffer.json()).confirmationSession, undefined);
    const { checkClosedQuotePanel } = await import("../helpers/quote-v3-panel-browser");
    await checkClosedQuotePanel(f.own.c.id, operator);
    for (const headers of [{}, operator, manager, admin]) {
      await json(get(options(), headers), 503);
      await json(get(staffPath + "?resource=review-checklist", headers), 503);
      await json(acceptancePost(staffPath + "/inspect", f.intent, headers), 503);
      await json(get("/api/business?resource=frozen-quotes&id=bad", headers), 503);
      await json(acceptancePost(staffPath, f.intent, headers), 503);
    }
    for (const [path, auth, max] of [
      [staffPath, operator, 1000000],
      [customerPath, customer, 5000],
    ] as const) {
      for (const [data, origin] of [
        ["{", acceptanceBase],
        ["{}", "https://other.example.invalid"],
        ["x".repeat(max + 1), acceptanceBase],
      ]) {
        await json(acceptancePost(path, data, { ...auth, origin }), 503);
      }
    }
    assert.deepEqual(await databaseFingerprints(db), before);
    console.log(
      "PASS B12 closed " +
        name +
        " before parsing, identity/roles and bad Origin/JSON/size, zero writes",
    );
  }
  await server.restart();
  const before = await databaseFingerprints(db);
  const scopePath =
    "/api/business" +
    qs({ resource: "quote-scope", id: f.own.c.id, expectedActorID: f.operator.id });
  assert.deepEqual(await json(get(scopePath, operator)), {
    actorID: f.operator.id,
    caseID: f.own.c.id,
    teamID: f.team.id,
    manager: false,
    admin: false,
  });
  await json(get(scopePath, manager), 403);
  await json(get(scopePath + "&id=1", operator), 400);
  const headers = { ...operator, "X-Quote-Team": String(f.team.id) };
  const inspect = (value: unknown, auth: Auth = headers) =>
    acceptancePost(staffPath + "/inspect", value, auth);
  const raw = JSON.stringify(f.intent);
  const prepared = await json(inspect(raw));
  const spaced = await json(inspect(JSON.stringify(f.intent, null, 2)));
  assert.equal(prepared.digest, spaced.digest);
  assert.notEqual(prepared.seal, spaced.seal);
  assert.deepEqual(Object.keys(prepared).sort(), [
    "action",
    "actorID",
    "caseID",
    "digest",
    "operationKey",
    "seal",
    "teamID",
  ]);
  const duplicate = '{"quote":{"costDefinition":"DO_NOT_STORE"},' + raw.slice(1);
  await json(inspect(duplicate), 400);
  await json(inspect({ ...f.intent, privateCostDefinition: "DO_NOT_STORE" }), 400);
  const badCost = structuredClone(f.intent);
  Object.assign(badCost.quote.lines[0], { costVersionID: null });
  await json(inspect(badCost), 403);
  await json(inspect(raw, { ...headers, "X-Quote-Team": "0" }), 400);
  const wrongTeam = { ...headers, "X-Quote-Team": String(f.team.id + 1) };
  await json(inspect(raw, wrongTeam), 403);
  await json(acceptancePost(staffPath, raw, wrongTeam), 403);
  const known = await acceptancePost(
    staffPath,
    { ...f.intent, expectedCaseRevision: 2147483647 },
    headers,
  );
  assert.equal(known.status, 409);
  assert.equal(known.headers.get("X-Quote-Outcome"), "not-applied");
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B13b authorized scope and canonical digest, exact byte seal, cost and team rejection, known zero-write conflict",
  );
  await json(get(options()), 401);
  await json(acceptancePost(customerPath, {}), 401);
  await json(
    acceptancePost(staffPath, f.intent, { ...operator, origin: "https://other.example.invalid" }),
    403,
  );
  await json(acceptancePost(customerPath, "{", customer), 400);
  await json(acceptancePost(staffPath, "x".repeat(1000001), operator), 413);
  await json(acceptancePost(staffPath, "x".repeat(1000001), headers), 413);
  await json(acceptancePost(customerPath, "x".repeat(5001), customer), 413);
  for (const [path, auth, limit] of [
    [staffPath, operator, 1000000],
    [customerPath, customer, 5000],
  ] as const) {
    const padded = "{}" + " ".repeat(limit - 2);
    await json(acceptancePost(path, padded, auth), 400);
  }
  await json(get(options() + "&caseID=1", operator), 400);
  await json(get(options({ teamID: f.team.id }), operator), 400);
  await json(get(options({ capabilityID: f.capability.id }), operator), 400);
  await json(acceptancePost(staffPath + "?resource=options", f.intent, operator), 400);
  await json(get(costOptions(f.operator.id), operator), 403);
  await json(get(options({ caseID: f.foreignCase.c.id }), operator), 404);
  await json(
    get(options({ expectedCaseRevision: f.query.expectedCaseRevision + 1 }), operator),
    409,
  );
  const safe = await json(get(options(), operator));
  assert.equal(safe.price.id, f.price.id);
  assert.ok(safe.capabilities.some((c: { id: number }) => c.id === f.capability.id));
  assert.doesNotMatch(JSON.stringify(safe), /COST_ONLY_SECRET|costVersion|qualificationBasis/);
  await json(
    get(
      costOptions(f.manager.id).replace("fulfillment=direct", "fulfillment=unrecognized"),
      manager,
    ),
    400,
  );
  const otherCapability = costOptions(f.manager.id).replace(
    "capabilityID=" + f.capability.id,
    "capabilityID=" + f.alternative.id,
  );
  assert.deepEqual(await json(get(otherCapability, manager)), { costs: [] });
  const privateOptions = await json(get(costOptions(f.manager.id), manager));
  assert.deepEqual(
    privateOptions.costs.map((c: { id: number }) => c.id),
    [cost.id],
  );
  assert.deepEqual(
    await json(get(costOptions(f.manager.id), { ...manager, "X-Quote-Team": String(f.team.id) })),
    privateOptions,
    "team-only cost callers retain their compatible options",
  );
  const mgrCatalog = await json(
    get(options({ expectedActorID: f.manager.id }), {
      ...manager,
      "X-Quote-Team": String(f.team.id),
      "X-Quote-Parties": "1",
    }),
  );
  const selectedRef = (id: number) =>
    mgrCatalog.capabilities.find((c: { id: number }) => c.id === id).reference;
  assert.match(selectedRef(f.capability.id), /^[0-9a-f]{64}$/);
  const boundCost = {
    ...manager,
    "X-Quote-Team": String(f.team.id),
    "X-Quote-Reference": selectedRef(f.capability.id),
  };
  assert.deepEqual(await json(get(costOptions(f.manager.id), boundCost)), privateOptions);
  for (const mismatch of [
    { "X-Quote-Team": String(f.foreign.id) },
    { "X-Quote-Reference": selectedRef(f.alternative.id) },
  ])
    await json(get(costOptions(f.manager.id), { ...boundCost, ...mismatch }), 409);
  assert.doesNotMatch(
    JSON.stringify(privateOptions),
    /COST_ONLY_SECRET|reviewReason|definitionDigest/,
  );
  assert.deepEqual(await databaseFingerprints(db), before);
  console.log(
    "PASS B12 native role, case, revision, strict resource query, Origin and independent byte limits",
  );
  // An anomalous second effective version ends halfway through the requested service.
  await assemblyCost(f, { validUntil: f.at(24.5) });
  const beforeOverlap = await databaseFingerprints(db);
  const denied = await json(get(costOptions(f.manager.id), manager), 503);
  assert.deepEqual(Object.keys(denied), ["error"]);
  const later = new URL(costOptions(f.manager.id), acceptanceBase);
  later.searchParams.set("startsAt", f.at(24.5));
  later.searchParams.set("endsAt", f.at(26));
  assert.deepEqual(await json(get(later.pathname + later.search, manager)), privateOptions);
  assert.deepEqual(await databaseFingerprints(db), beforeOverlap);
  console.log(
    "PASS B12 partial cost overlap closes manager options, exclusive end restores unique cost",
  );
  await f.retirePrice(f.price);
  const text = "范".repeat(3900);
  const largePrice = await f.createPrice({
    scopeSnapshot: {
      included: text,
      excluded: text,
      materialsPolicyRef: text,
      responseWindow: text,
      overage: text,
      deliverables: text,
    },
  });
  const heavy = structuredClone(f.intent);
  heavy.quote.lines = Array.from({ length: 16 }, () => ({
    ...f.intent.quote.lines[0],
    clientLineKey: randomUUID(),
    priceID: largePrice.id,
  }));
  assert.ok(Buffer.byteLength(JSON.stringify(heavy)) < 1000000);
  const beforeExpansion = await databaseFingerprints(db);
  await json(acceptancePost(staffPath, heavy, operator), 413);
  assert.deepEqual(await databaseFingerprints(db), beforeExpansion);
  console.log(
    "PASS B12 in-limit intent, expanded frozen snapshots exceed staff limit, 413 and no writes",
  );
  const { recoverStaffSave } = await import("../helpers/quote-v3-recovery-browser");
  const saved = await recoverStaffSave(
    server,
    db,
    f.operator.id,
    f.own.c.id,
    f.team.id,
    operator,
    manager,
    JSON.stringify({ ...heavy, operationKey: randomUUID() }),
    async () => {
      await f.retirePrice(largePrice);
      const freshPrice = await f.createPrice();
      f.intent.quote.lines[0].priceID = freshPrice.id;
      return JSON.stringify(f.intent, null, 2);
    },
    async (enabled) => {
      await p.update({
        collection: "staff",
        id: f.operator.id,
        user: f.admin,
        data: { additionalRoles: enabled ? ["manager"] : [] },
      });
      await json(get(scopePath, operator), 401);
      Object.assign(operator, await login(f.operator.email));
      assert.equal((await json(get(scopePath, operator))).manager, enabled);
    },
    {
      adminID: f.admin.id,
      otherCaseID: f.neighbor.c.id,
      customerID: account.id,
      headers: admin,
      move: async (away) => {
        const team = away ? f.foreign.id : f.team.id;
        await p.update({
          collection: "inquiries",
          id: f.own.inquiry.id,
          user: f.admin,
          data: { team, owner: away ? f.foreignOperator.id : f.operator.id },
        });
        const path =
          "/api/business" +
          qs({ resource: "quote-scope", id: f.own.c.id, expectedActorID: f.admin.id });
        assert.equal((await json(get(path, admin))).teamID, team);
        assert.equal(
          (await p.findByID({ collection: "service-cases", id: f.own.c.id })).revision,
          f.own.c.revision,
        );
      },
    },
  );
  console.log(
    "PASS B12 original native staff intent replays after lost 200 and new Next process, zero extra writes",
  );
  const read = async () => {
    const detail = await json(get("/api/business" + qs({ id: f.own.c.id }), operator));
    const quote = detail.quotes.find((q: { id: number }) => q.id === saved.quote);
    assert.ok(quote);
    return { quote, revision: detail.case.revision };
  };
  const command = async (action: string, actor = f.operator.id) => {
    const { quote, revision } = await read();
    return {
      protocol: "quote-v3",
      action,
      expectedActorID: actor,
      caseID: f.own.c.id,
      operationKey: randomUUID(),
      expectedCaseRevision: revision,
      quote: saved.quote,
      expectedQuoteUpdatedAt: quote.updatedAt,
    };
  };
  const { reviewDraftEntry } = await import("../helpers/quote-v3-review-browser");
  await reviewDraftEntry(f.own.c.id, saved.quote, operator);
  await json(acceptancePost(staffPath, await command("submit-review"), operator));
  const ids = (await read()).quote.lines.map((l: { lineId: string }) => l.lineId);
  const pending = await read();
  const checklist = (actor: number, overrides = {}) =>
    staffPath +
    qs({
      resource: "review-checklist",
      expectedActorID: actor,
      caseID: f.own.c.id,
      expectedCaseRevision: pending.revision,
      quote: saved.quote,
      expectedQuoteUpdatedAt: pending.quote.updatedAt,
      ...overrides,
    });
  const bound = { ...manager, "X-Quote-Team": String(f.team.id) };
  const prior = await databaseFingerprints(db);
  const material = await json(get(checklist(f.manager.id), bound));
  assert.deepEqual(material.required, {
    responsibility: ids,
    unknownCost: ids,
    priceAdjustment: [],
    collection: [],
  });
  assert.equal(material.lines[0].costMinor, null);
  assert.equal(material.lines[0].basis.execution, "PRIVATE_PARTY_BASIS");
  assert.doesNotMatch(
    JSON.stringify(material),
    /costVersion|definitionDigest|privateIntentDigest|signature/,
  );
  await json(
    get(checklist(f.operator.id), { ...operator, "X-Quote-Team": String(f.team.id) }),
    403,
  );
  await json(get(checklist(f.manager.id), manager), 400);
  await json(
    get(checklist(f.manager.id), { ...manager, "X-Quote-Team": String(f.foreign.id) }),
    409,
  );
  await json(
    get(checklist(f.manager.id, { expectedCaseRevision: pending.revision + 1 }), bound),
    409,
  );
  await json(get(checklist(f.manager.id, { expectedQuoteUpdatedAt: f.at(2) }), bound), 409);
  await json(get(checklist(f.manager.id) + "&quote=1", bound), 400);
  assert.deepEqual(await databaseFingerprints(db), prior);
  console.log(
    "PASS B13i pending checklist binds reviewer, team, revision and frozen quote; zero writes",
  );
  await json(
    acceptancePost(
      staffPath,
      {
        ...(await command("review", f.manager.id)),
        decision: "approved",
        reason: "Fictional explicit unknown-cost approval",
        selfReview: false,
        confirmations: {
          responsibility: ids,
          unknownCost: ids,
          priceAdjustment: [],
          collection: [],
        },
      },
      manager,
    ),
  );
  const { staffSendBrowser, pausedSendBrowser } = await import("../helpers/quote-v3-send-browser");
  const stage = async (value: "paused" | "discovery") =>
    json(
      acceptancePost(
        staffPath,
        {
          action: "stage",
          protocol: "quote-v3",
          expectedActorID: f.operator.id,
          caseID: f.own.c.id,
          expectedCaseRevision: (await read()).revision,
          operationKey: randomUUID(),
          stage: value,
          reason: "核实此服务单的发出条件",
        },
        operator,
      ),
    );
  await stage("paused");
  const paused = await databaseFingerprints(db);
  await pausedSendBrowser(f.own.c.id, saved.quote, operator);
  assert.deepEqual(await databaseFingerprints(db), paused);
  await stage("discovery");
  const approved = await read();
  const firstSend = await staffSendBrowser(
    {
      actor: f.operator.id,
      caseID: f.own.c.id,
      team: f.team.id,
      quote: saved.quote,
      updatedAt: approved.quote.updatedAt,
      revision: approved.revision,
      expiresAt: approved.quote.expiresAt,
      headers: operator,
      fingerprint: () => databaseFingerprints(db),
    },
    {
      pause: async (paused) => {
        const { capabilityWriteToken } = await import("../../src/cms/catalog-pricing/capabilities");
        const row = await p.findByID({ collection: "provider-capabilities", id: f.capability.id });
        await p.update({
          collection: "provider-capabilities",
          id: row.id,
          context: { capabilityWriteToken },
          data: { revision: row.revision + 1, accepting: paused ? "paused" : "open" },
        });
      },
    },
  );
  const afterSend = await databaseFingerprints(db);
  assert.equal((await json(acceptancePost(staffPath, firstSend, operator))).duplicate, true);
  assert.deepEqual(await databaseFingerprints(db), afterSend);
  const listing = await json(
    get(
      "/api/business/customer" +
        qs({ resource: "quotes", caseID: f.own.c.id, expectedCustomerID: account.id }),
      customer,
    ),
  );
  const sent = listing.docs.find((q: { id: number }) => q.id === saved.quote);
  assert.equal(sent.status, "sent");
  assert.doesNotMatch(JSON.stringify(listing), /costVersion|COST_ONLY_SECRET|PRIVATE_PARTY_BASIS/);
  const original = JSON.stringify({
    action: "confirm",
    confirmationVersion: 2,
    expectedCustomerID: account.id,
    quote: saved.quote,
    key: randomUUID(),
    expectedQuoteUpdatedAt: sent.updatedAt,
    expectedQuoteFingerprint: sent.contractFingerprint,
  });
  const funnel = async () => (await json(get("/api/reporting", operator))).summary.funnel;
  const beforeConfirmation = await funnel();
  const replay = await lostAndRestart(server, customerPath, original, customer);
  assert.deepEqual(replay, { case: f.own.c.id, quote: saved.quote, duplicate: true });
  assert.equal((await read()).quote.status, "accepted");
  assert.deepEqual(await funnel(), { ...beforeConfirmation, won: beforeConfirmation.won + 1 });
  console.log(
    "PASS B15 original reporting HTTP counts one native confirmation after lost response, restart and replay",
  );
  const { staffFrozenBrowser } = await import("../helpers/quote-v3-staff-browser");
  const subjectName = "同名执行主体" + "文".repeat(150);
  const provider = await assemblyProvider(f);
  await p.update({
    collection: "staff",
    id: f.other.id,
    user: f.admin,
    data: { name: subjectName },
  });
  await p.update({
    collection: "providers",
    id: provider.id,
    user: f.admin,
    data: { organisation: subjectName },
  });
  const supplier = await f.createCapability(f.operator, {
    subjectType: "provider",
    staff: null,
    provider: provider.id,
  });
  const subjects = { name: subjectName, staff: f.alternative.id, supplier: supplier.id };
  const payee = await assemblyProvider(f);
  const foreignPayee = await assemblyProvider(f, f.foreign.id);
  const aliasPayee = await assemblyProvider(f);
  await p.update({
    collection: "providers",
    id: aliasPayee.id,
    user: f.admin,
    data: { organisation: "Hua Companion" },
  });
  const beforeRead = await databaseFingerprints(db);
  const frozen = (fields = {}) =>
    "/api/business" +
    qs({ resource: "frozen-quotes", id: f.own.c.id, expectedActorID: f.operator.id, ...fields });
  await json(get(frozen(), manager), 403);
  await json(get(frozen() + "&id=" + f.own.c.id, operator), 400);
  await json(get(frozen({ teamID: f.team.id }), operator), 400);
  await json(get(frozen({ id: f.foreignCase.c.id }), operator), 404);
  await json(get(frozen({ id: f.neighbor.c.id }), operator), 404);
  const exact = await json(get(frozen(), operator));
  assert.equal(exact.actorID, f.operator.id);
  assert.equal(exact.caseID, f.own.c.id);
  assert.equal(
    exact.quotes.find((q: { id: number }) => q.id === saved.quote).contractFingerprint,
    sent.contractFingerprint,
  );
  assert.doesNotMatch(
    JSON.stringify(exact),
    /reviewReason|COST_ONLY_SECRET|PRIVATE_PARTY_BASIS|dedupe|costVersion|confirmedBy/,
  );
  assert.deepEqual(await databaseFingerprints(db), beforeRead);
  console.log(
    "PASS B13a actor and case bound frozen read, strict parameters, public fields and zero writes",
  );
  assert.equal(exact.teamID, f.team.id);
  const currentOptions = options({ expectedCaseRevision: exact.caseRevision });
  assert.ok(
    (await json(get(currentOptions, { ...operator, "X-Quote-Team": String(f.team.id) }))).price,
  );
  const directoryHeaders = {
    ...operator,
    "X-Quote-Team": String(f.team.id),
    "X-Quote-Parties": "1",
  };
  assert.equal((await json(get(currentOptions, operator))).parties, undefined);
  await json(get(currentOptions, { ...operator, "X-Quote-Parties": "1" }), 400);
  await json(
    get(currentOptions, { ...directoryHeaders, "X-Quote-Team": String(f.foreign.id) }),
    409,
  );
  const directory = (await json(get(currentOptions, directoryHeaders))).parties;
  const publicChoices = await json(get(currentOptions, directoryHeaders));
  assert.ok(publicChoices.capabilities.every((c: object) => !Object.hasOwn(c, "reference")));
  assert.deepEqual(Object.keys(directory).sort(), ["collect", "company", "members"]);
  assert.ok(directory.members.every((m: object) => Object.keys(m).sort().join() === "key,name"));
  const memberKeys = directory.members.map((m: { key: string }) => m.key);
  assert.ok(memberKeys.includes("provider:" + payee.id));
  for (const forbidden of [
    "staff:" + f.foreignOperator.id,
    "provider:" + foreignPayee.id,
    "provider:" + aliasPayee.id,
  ])
    assert.ok(!memberKeys.includes(forbidden));
  assert.deepEqual(await databaseFingerprints(db), beforeRead);
  console.log(
    "PASS B13f team-bound responsibility choices use only approved in-scope names and IDs, independent of execution capability",
  );
  await json(get(currentOptions, { ...operator, "X-Quote-Team": String(f.foreign.id) }), 409);
  await json(get(currentOptions, { ...operator, "X-Quote-Team": "invalid" }), 400);
  assert.equal(
    exact.quotes.find((q: { id: number }) => q.id === saved.quote).updatedAt,
    (await read()).quote.updatedAt,
  );
  console.log(
    "PASS B13d native copy source timestamp and case revision, original team required for catalog lookup",
  );
  const { staffCopyBrowser } = await import("../helpers/quote-v3-copy-browser");
  await staffCopyBrowser(
    f.own.c.id,
    saved.quote,
    operator,
    manager,
    f.intent.quote.title,
    subjects,
  );
  assert.deepEqual(
    await databaseFingerprints(db),
    beforeRead,
    "preparing a new version is read-only",
  );
  await staffFrozenBrowser(
    f.own.c.id,
    f.operator.id,
    f.intent.quote.title,
    operator,
    manager,
    f.neighbor.c.id,
    account.id,
    async (allowed) => {
      if (!allowed) assert.deepEqual(await databaseFingerprints(db), beforeRead);
      await p.update({
        collection: "inquiries",
        id: f.own.inquiry.id,
        user: f.admin,
        data: { owner: allowed ? f.operator.id : f.other.id },
      });
    },
  );
  const renewed = await login(f.operator.email);
  const createVersion = async (title: string) => {
    const { revision } = await readWithRenewed();
    const lines = [1, 2].map((n) => ({
      ...f.intent.quote.lines[0],
      clientLineKey: randomUUID(),
      label: "Fictional service " + n,
    }));
    return json(
      acceptancePost(
        staffPath,
        {
          ...f.intent,
          expectedCaseRevision: revision,
          operationKey: randomUUID(),
          quote: { ...f.intent.quote, title, lines },
        },
        renewed,
      ),
    );
  };
  async function readWithRenewed() {
    return (await json(get("/api/business" + qs({ id: f.own.c.id }), renewed))).case;
  }
  const sourceTitle = "V".repeat(200);
  await createVersion(sourceTitle);
  const { staffCopyRevisionBrowser } = await import("../helpers/quote-v3-copy-browser");
  let afterConcurrentSave: Awaited<ReturnType<typeof databaseFingerprints>> | undefined;
  await staffCopyRevisionBrowser(f.own.c.id, renewed, sourceTitle, async () => {
    await createVersion("Concurrent independent quote");
    afterConcurrentSave = await databaseFingerprints(db);
  });
  assert.deepEqual(await databaseFingerprints(db), afterConcurrentSave);
  const { staffAgreementBrowser } = await import("../helpers/quote-v3-agreement-browser");
  let beforeAgreement = await databaseFingerprints(db);
  await staffAgreementBrowser(
    f.own.c.id,
    renewed,
    {
      provider: payee.id,
      staff: f.other.id,
      foreignStaff: f.foreignOperator.id,
      capability: f.capability.id,
    },
    async (enabled) => {
      assert.deepEqual(await databaseFingerprints(db), beforeAgreement);
      await p.updateGlobal({
        slug: "public-company-settings",
        data: { allowQuoteCollection: enabled },
      });
      beforeAgreement = await databaseFingerprints(db);
    },
    async (change) => {
      assert.deepEqual(await databaseFingerprints(db), beforeAgreement);
      if (change === "unknown" || change === "known") {
        await p.updateGlobal({
          slug: "public-company-settings",
          data: { companyName: change === "unknown" ? "" : "Fictional verified HUA company" },
        });
      } else if (change === "rename" || change === "restore") {
        await p.update({
          collection: "staff",
          id: f.other.id,
          user: f.admin,
          data: { name: change === "rename" ? "已更名的执行人" : subjectName },
        });
      } else {
        const { capabilityWriteToken } = await import("../../src/cms/catalog-pricing/capabilities");
        const row = await p.findByID({ collection: "provider-capabilities", id: f.alternative.id });
        await p.update({
          collection: "provider-capabilities",
          id: row.id,
          context: { capabilityWriteToken },
          data: { accepting: change === "pause" ? "paused" : "open", revision: row.revision + 1 },
        });
      }
      beforeAgreement = await databaseFingerprints(db);
    },
  );
  assert.deepEqual(await databaseFingerprints(db), beforeAgreement);
  const { staffPricingBrowser } = await import("../helpers/quote-v3-pricing-browser");
  const alternativeCost = await assemblyCost(f, {
    subjectID: f.other.id,
    capabilityID: f.alternative.id,
  });
  const pricingManager = await login(f.manager.email);
  const actorQuery = new URL(costOptions(f.manager.id), acceptanceBase);
  actorQuery.searchParams.set("expectedCaseRevision", String((await readWithRenewed()).revision));
  actorQuery.searchParams.set("capabilityID", String(f.alternative.id));
  const costResult = await json(get(actorQuery.pathname + actorQuery.search, pricingManager));
  assert.equal(costResult.costs[0].id, alternativeCost.id);
  const target = {
    caseID: f.own.c.id,
    team: f.team.id,
    capability: f.alternative.id,
    costID: alternativeCost.id,
    amount: costResult.costs[0].unitCostMinor,
  };
  let pricingBefore = await databaseFingerprints(db);
  const activePrice = await p.findByID({
    collection: "catalog-price-versions",
    id: f.intent.quote.lines[0].priceID,
  });
  let overlap: typeof alternativeCost | undefined;
  await staffPricingBrowser({
    ...target,
    headers: pricingManager,
    changedIdentity: renewed,
    fixed: true,
    mutate: async (op) => {
      assert.deepEqual(await databaseFingerprints(db), pricingBefore);
      if (op === "overlap") {
        overlap = await assemblyCost(f, {
          subjectID: f.other.id,
          capabilityID: f.alternative.id,
          validUntil: f.at(24.5),
        });
      } else if (op === "restoreCost") {
        const { versionStorageToken } = await import("../../src/cms/catalog-pricing/versions");
        assert.ok(overlap);
        await p.update({
          collection: "catalog-cost-versions",
          id: overlap.id,
          context: { versionStorageToken },
          data: {
            state: "retired",
            revision: overlap.revision + 1,
            retireReason: "End transient fixture overlap",
          },
        });
      } else {
        const { capabilityWriteToken } = await import("../../src/cms/catalog-pricing/capabilities");
        const actual = await p.findByID({
          collection: "provider-capabilities",
          id: f.alternative.id,
        });
        await p.update({
          collection: "provider-capabilities",
          id: actual.id,
          context: { capabilityWriteToken },
          data: {
            revision: actual.revision + 1,
            qualificationBasis:
              op === "revise" ? "Reverified changed basis" : f.alternative.qualificationBasis,
          },
        });
      }
      pricingBefore = await databaseFingerprints(db);
    },
    replacePrice: async () => {
      assert.deepEqual(await databaseFingerprints(db), pricingBefore);
      await f.retirePrice(activePrice);
      await f.createPrice({ priceMode: "from", priceConditions: "需核对实际服务时间" });
      pricingBefore = await databaseFingerprints(db);
    },
  });
  await staffPricingBrowser({ ...target, headers: renewed, fixed: false });
  assert.deepEqual(await databaseFingerprints(db), pricingBefore);
  const { staffSaveBrowser } = await import("../helpers/quote-v3-save-browser");
  let sample = "";
  let chosenCost = target.costID;
  for (const width of [1440, 390]) {
    sample = await staffSaveBrowser({
      caseID: target.caseID,
      capability: target.capability,
      headers: width === 1440 ? pricingManager : renewed,
      costID: width === 1440 ? target.costID : undefined,
      width,
      restart: async () => {
        const pid = server!.processID();
        await server!.restart();
        assert.notEqual(server!.processID(), pid);
      },
      fingerprint: () => databaseFingerprints(db),
      revise: async (changed) => {
        const { capabilityWriteToken } = await import("../../src/cms/catalog-pricing/capabilities");
        const row = await p.findByID({
          collection: "provider-capabilities",
          id: target.capability,
        });
        await p.update({
          collection: "provider-capabilities",
          id: row.id,
          context: { capabilityWriteToken },
          data: {
            revision: row.revision + 1,
            qualificationBasis: changed
              ? "Changed after editor selection"
              : f.alternative.qualificationBasis,
          },
        });
      },
      replaceCost: async () => {
        const { versionStorageToken } = await import("../../src/cms/catalog-pricing/versions");
        const row = await p.findByID({ collection: "catalog-cost-versions", id: target.costID });
        await p.update({
          collection: "catalog-cost-versions",
          id: row.id,
          context: { versionStorageToken },
          data: {
            state: "retired",
            revision: row.revision + 1,
            retireReason: "Replace selected cost for B13h",
          },
        });
        chosenCost = (
          await assemblyCost(f, { subjectID: f.other.id, capabilityID: target.capability })
        ).id;
        return chosenCost;
      },
      rejectChanged: async (raw) => {
        for (const change of ["catalog", "name"]) {
          const body = JSON.parse(raw);
          body.expectedCaseRevision = (await readWithRenewed()).revision;
          body.operationKey = randomUUID();
          const original = body.quote.lines[0].selection;
          if (change === "catalog") original.catalog = "0".repeat(64);
          else original.names[1] = "Previously selected party name";
          await json(acceptancePost(staffPath, body, pricingManager), 409);
        }
      },
    });
  }
  const { reviewWorkflow } = await import("../helpers/quote-v3-review-browser");
  for (const self of [false, true]) {
    const author = self ? f.admin : f.manager;
    const original: typeof f.intent = JSON.parse(sample);
    delete original.source;
    original.expectedActorID = author.id;
    original.operationKey = randomUUID();
    original.expectedCaseRevision = (await readWithRenewed()).revision;
    const line = original.quote.lines[0];
    delete line.selection;
    line.costVersionID = chosenCost;
    const unknown = structuredClone(line);
    unknown.clientLineKey = randomUUID();
    delete unknown.costVersionID;
    unknown.paymentArrangement.kind = "hua-collects-for-third-party";
    unknown.paymentArrangement.collection = {
      beneficiary: {
        kind: "provider",
        id: payee.id,
        basisRef: "BENEFICIARY_BASIS",
        duty: "转付受益方",
      },
      reason: "COLLECTION_INTERNAL",
      customerNote: "约定代收",
    };
    original.quote.lines = [line, unknown];
    await p.updateGlobal({ slug: "public-company-settings", data: { allowQuoteCollection: true } });
    const authorHeaders = await login(author.email);
    const made = await json(acceptancePost(staffPath, original, authorHeaders));
    await reviewWorkflow({
      caseID: f.own.c.id,
      quote: made.quote,
      self,
      operator: renewed,
      manager: self ? undefined : authorHeaders,
      admin: await login(f.admin.email),
      fingerprint: () => databaseFingerprints(db),
      restart: async () => {
        const pid = server!.processID();
        await server!.restart();
        assert.notEqual(server!.processID(), pid);
      },
    });
    const revision = (await readWithRenewed()).revision;
    assert.equal(
      revision,
      original.expectedCaseRevision + 3,
      "one create, submission and decision",
    );
    const { readQuoteV3Private } = await import("../../src/server/business/quote-v3-projection");
    const verified = await readQuoteV3Private(p, f.actors.get(f.admin.id)!, {
      expectedActorID: f.admin.id,
      caseID: f.own.c.id,
      expectedCaseRevision: revision,
      quote: made.quote,
    });
    assert.equal(verified.proof?.reviewer, f.admin.id);
    const record = verified.proof!.record;
    assert.equal(record.selfReview, self);
    assert.equal(record.reason, self ? "PRIVATE_B13I_SELF" : "PRIVATE_B13I_APPROVAL");
    assert.equal(record.decision, self ? "rejected" : "approved");
    if (!self) {
      assert.deepEqual(record.confirmed, record.required);
      const approved = await json(get(frozen(), renewed));
      const previous = approved.quotes.find((q: { id: number }) => q.id === saved.quote);
      const next = approved.quotes.find((q: { id: number }) => q.id === made.quote);
      assert.equal(previous.status, "accepted");
      assert.ok(previous.confirmedAt);
      assert.equal(previous.contractFingerprint, sent.contractFingerprint);
      assert.equal(next.reviewStatus, "approved");
      const secondContract = structuredClone(original.quote);
      secondContract.terms = "Changes require notice.\n  Refunds follow the written schedule.";
      secondContract.lines[0].responsibility.aftercare.duty =
        "Provide a handover.\nAnswer follow-up questions.";
      secondContract.lines[1].paymentArrangement.collection!.customerNote =
        "约定代收\n分两次转付。";
      const sibling = await json(
        acceptancePost(
          staffPath,
          {
            ...original,
            quote: secondContract,
            expectedCaseRevision: revision,
            operationKey: randomUUID(),
          },
          authorHeaders,
        ),
      );
      const nativeDraft = async () => {
        const view = await json(get(frozen(), renewed));
        const quote = view.quotes.find((q: { id: number }) => q.id === sibling.quote);
        return {
          protocol: "quote-v3",
          caseID: f.own.c.id,
          expectedCaseRevision: view.caseRevision,
          quote: sibling.quote,
          expectedQuoteUpdatedAt: quote.updatedAt,
        };
      };
      await json(
        acceptancePost(
          staffPath,
          {
            ...(await nativeDraft()),
            action: "submit-review",
            expectedActorID: f.operator.id,
            operationKey: randomUUID(),
          },
          renewed,
        ),
      );
      const pending = await nativeDraft();
      const admin = await login(f.admin.email);
      const list = await json(
        get(
          checklist(f.admin.id, {
            expectedCaseRevision: pending.expectedCaseRevision,
            expectedQuoteUpdatedAt: pending.expectedQuoteUpdatedAt,
            quote: sibling.quote,
          }),
          { ...admin, "X-Quote-Team": String(f.team.id) },
        ),
      );
      await json(
        acceptancePost(
          staffPath,
          {
            ...pending,
            action: "review",
            expectedActorID: f.admin.id,
            operationKey: randomUUID(),
            decision: "approved",
            reason: "核对同一服务单的下一份独立报价",
            selfReview: false,
            confirmations: list.required,
          },
          admin,
        ),
      );
      const ready = await nativeDraft();
      await staffSendBrowser(
        {
          actor: f.operator.id,
          caseID: f.own.c.id,
          team: f.team.id,
          quote: sibling.quote,
          updatedAt: ready.expectedQuoteUpdatedAt,
          revision: ready.expectedCaseRevision + 1,
          expiresAt: next.expiresAt,
          headers: renewed,
          fingerprint: () => databaseFingerprints(db),
        },
        {
          first: made.quote,
          previous: saved.quote,
          restart: async () => {
            const pid = server!.processID();
            await server!.restart();
            assert.notEqual(server!.processID(), pid);
          },
        },
      );
      const after = await json(get(frozen(), renewed));
      const superseded = after.quotes.find((q: { id: number }) => q.id === saved.quote);
      assert.equal(superseded.status, "superseded");
      assert.equal(superseded.confirmedAt, previous.confirmedAt);
      assert.equal(superseded.contractFingerprint, previous.contractFingerprint);
      const current = await p.findByID({ collection: "service-cases", id: f.own.c.id, depth: 0 });
      assert.equal(current.stage, "awaiting-confirmation");
      assert.equal(current.latestQuote, sibling.quote);
      assert.equal(current.acceptedQuote, null);
      assert.equal(current.revision, ready.expectedCaseRevision + 2);
      assert.equal(
        after.quotes.find((q: { id: number }) => q.id === made.quote).status,
        "superseded",
      );
    } else {
      assert.equal(record.confirmed.responsibility.length, 1);
      assert.deepEqual(record.confirmed.unknownCost, []);
    }
  }
  const legacy = await (
    await import("../helpers/customer-business-fixture")
  ).businessCustomer(p, false);
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: legacy.account.id,
      inquiry: f.own.inquiry.id,
      active: true,
      verificationReason: "Fictional B14a history",
      verifiedBy: f.admin.id,
      verifiedAt: new Date().toISOString(),
      dedupe: randomUUID(),
    },
  });
  const nativeMarker = "X-Quote-Confirmation-Session";
  const marker = async (headers: Auth, path: string) => {
    const response = await get(path, { ...headers, [nativeMarker]: "read" });
    assert.equal(response.status, 200);
    const value = response.headers.get(nativeMarker);
    assert.match(value ?? "", /^[0-9a-f]{64}$/);
    return value!;
  };
  const quoteList = (id: number) =>
    "/api/business/customer" +
    qs({ resource: "quotes", caseID: f.own.c.id, expectedCustomerID: id });
  const scopedMarker = await marker(customer, quoteList(account.id));
  const legacyMarker = await marker(
    { cookie: "hua-customer=" + legacy.token },
    "/api/business/customer?expectedCustomerID=" + legacy.account.id,
  );
  const { businessCustomer } = await import("../helpers/customer-business-fixture");
  const viewer = await businessCustomer(p);
  await businessGrant(p, f.admin, viewer.account.id, "service-case", f.own.c.id, "view");
  const viewHeaders = { cookie: "hua-customer=" + viewer.token };
  const viewList = quoteList(viewer.account.id);
  const viewed = await get(viewList, viewHeaders);
  assert.equal(viewed.status, 200);
  assert.equal(viewed.headers.get(nativeMarker), null);
  assert.ok((await viewed.json()).docs.some((q: { id: number }) => q.id === saved.quote));
  assert.equal((await get(viewList, { ...viewHeaders, [nativeMarker]: "read" })).status, 404);
  const viewOnlyOffer = await json(get(viewList, { ...viewHeaders, [nativeMarker]: "offer" }));
  assert.equal(viewOnlyOffer.confirmationSession, undefined);
  assert.ok(viewOnlyOffer.docs.some((q: { id: number }) => q.id === saved.quote));
  const secondToken = randomBytes(32).toString("hex");
  await p.create({
    collection: "customer-sessions",
    data: {
      customer: account.id,
      tokenHash: customerHash(secondToken),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    },
  });
  const secondCookie = { cookie: "hua-customer=" + secondToken };
  const secondMarker = await marker(secondCookie, quoteList(account.id));
  assert.notEqual(secondMarker, scopedMarker);
  const beforeRefused = await databaseFingerprints(db);
  await json(
    acceptancePost(customerPath, original, { ...secondCookie, [nativeMarker]: scopedMarker }),
    401,
  );
  assert.deepEqual(await databaseFingerprints(db), beforeRefused);
  console.log(
    "PASS B14b native same-account session rotation refuses old recovery binding; view-only quote read cannot authorize confirmation",
  );
  const current = await readWithRenewed();
  const { customerQuoteBrowser } = await import("../helpers/quote-v3-customer-browser");
  const beforeCustomerRead = await databaseFingerprints(db);
  for (const historicalTrack of [false, true]) {
    await customerQuoteBrowser(
      historicalTrack ? { cookie: "hua-customer=" + legacy.token } : customer,
      current.latestQuote,
      saved.quote,
      historicalTrack,
    );
    assert.deepEqual(await databaseFingerprints(db), beforeCustomerRead);
  }
  const { recoverCustomerQuoteInBrowser } =
    await import("../helpers/quote-v3-customer-recovery-browser");
  const { quoteV3CustomerDraft } = await import("../../src/components/customer/quote-v3/draft");
  const scopedOriginal = quoteV3CustomerDraft(
    {
      sessionBinding: scopedMarker,
      customerID: account.id,
      caseID: f.own.c.id,
      quoteID: saved.quote,
      expectedQuoteUpdatedAt: sent.updatedAt,
      expectedQuoteFingerprint: sent.contractFingerprint,
    },
    JSON.parse(original).key,
  );
  assert.equal(scopedOriginal.body, original);
  await recoverCustomerQuoteInBrowser(secondCookie, scopedOriginal, "session-changed");
  await recoverCustomerQuoteInBrowser(customer, scopedOriginal);
  assert.deepEqual(await databaseFingerprints(db), beforeCustomerRead);
  const latest = (await json(get(frozen(), renewed))).quotes.find(
    (q: { id: number }) => q.id === current.latestQuote,
  );
  assert.equal(latest.status, "sent");
  await recoverCustomerQuoteInBrowser(
    { cookie: "hua-customer=" + legacy.token },
    quoteV3CustomerDraft(
      {
        sessionBinding: legacyMarker,
        customerID: legacy.account.id,
        caseID: f.own.c.id,
        quoteID: latest.id,
        track: "legacy",
        expectedQuoteUpdatedAt: latest.updatedAt,
        expectedQuoteFingerprint: latest.contractFingerprint,
      },
      randomUUID(),
    ),
    async () => {
      const afterFirst = await databaseFingerprints(db);
      assert.notDeepEqual(afterFirst, beforeCustomerRead);
      assert.equal((await readWithRenewed()).acceptedQuote, latest.id);
      const oldPID = server!.processID();
      await server!.restart();
      assert.notEqual(oldPID, server!.processID());
      return async () => assert.deepEqual(await databaseFingerprints(db), afterFirst);
    },
  );
  console.log(
    "PASS B12 real staff login and native customer verify, create/review/send/confirm, lost 200 then original Cookie/body/key across Next restart",
  );
  const { firstCustomerQuoteBrowser, customerOfferRaces } =
    await import("../helpers/quote-v3-first-confirm-browser");
  await firstCustomerQuoteBrowser(p, db);
  await customerOfferRaces(p, db);
} finally {
  try {
    await server?.close();
  } finally {
    await p.destroy();
    await db.end();
  }
}
process.exit(0);
