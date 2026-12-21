import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import { quoteCommandPreflight } from "../helpers/quote-command-preflight.mjs";
import {
  acceptanceBase,
  acceptancePost,
  acceptanceServer,
} from "../helpers/customer-acceptance-server";
import { exerciseDeliveryBrowser } from "../helpers/delivery-browser";

await quoteCommandPreflight();
const token = process.env.HUA_DELIVERY_STORAGE_RUN_ID;
assert.match(token ?? "", /^[a-f0-9]{32}$/);
assert.equal(token, process.env.HUA_CRM_RESTORE_RUN_ID);
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  assert.equal((await db.query("SELECT delivery_storage_owner($1) ok", [token])).rows[0].ok, true);
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { quoteConfirmFixture } = await import("../helpers/quote-confirm-fixture");
    const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
    const { resourceFixture, releaseFixture } =
      await import("../helpers/delivery-resource-fixture");
    const { changeDecisionGrant } = await import("../../src/server/delivery/decision-grants");
    const { draftAmendment, readAmendment } = await import("../../src/server/delivery/amendments");
    const { submitAmendment, reviewAmendment } =
      await import("../../src/server/delivery/amendment-review");
    const { sendAmendment } = await import("../../src/server/delivery/amendment-confirm");
    const { readCaseProgress } = await import("../../src/server/delivery/case-progress");
    const old = await quoteConfirmFixture(p, true);
    await confirmQuoteV3(p, old.principal, old.body);
    const fresh = await quoteConfirmFixture(p, false, "delivery");
    const staff = "/api/business/delivery";
    const customer = "/api/business/customer/delivery";
    const login = async (email: string, password: string) => {
      const auth = await p.login({ collection: "staff", data: { email, password } });
      return { authorization: "JWT " + auth.token };
    };
    const get = async (path: string, headers: Record<string, string>, status = 200) => {
      const r = await fetch(acceptanceBase + path, { headers });
      assert.equal(r.status, status, path);
      assert.equal(r.headers.get("cache-control"), "no-store");
      const data = await r.json();
      assert.doesNotMatch(
        JSON.stringify(data),
        /PRIVATE|basisRef|signature|cost|grantID|sessionID|termsSource|evidence|qualification|reference"/i,
      );
      return data;
    };
    const post = async (
      path: string,
      body: unknown,
      headers: Record<string, string>,
      status = 200,
    ) => {
      const r = await acceptancePost(path, body, headers);
      assert.equal(r.status, status, path);
      assert.equal(r.headers.get("cache-control"), "no-store");
      return r.json();
    };
    const owner = await login(fresh.x.f.operator.email, fresh.x.f.password);
    const reader = await login(fresh.x.f.manager.email, fresh.x.f.password);
    const legacy = await login(old.x.f.operator.email, old.x.f.password);
    const freshID = fresh.x.saved.case;
    const oldID = old.x.saved.case;
    process.env.SITE_LOCALES = "en,zh,ar";
    server = await acceptanceServer();
    await server.restart();
    await post("/api/business/customer/quote-v3", fresh.body, {
      cookie: fresh.headers.get("cookie")!,
    });
    for (const [id, headers] of [
      [oldID, legacy],
      [freshID, owner],
    ] as const) {
      const list = await get(staff, headers);
      assert.ok(list.rows.some((r: { caseID: number }) => r.caseID === id));
    }
    const url = staff + "/workspace?caseID=" + freshID;
    await get(url, {}, 401);
    await get(url + "&caseID=" + freshID, owner, 400);
    const preview = await get(url, owner);
    assert.equal(preview.lines.length, 3);
    assert.equal(preview.canItemize, true);
    assert.equal((await get(url, reader)).canItemize, false);
    await post(
      staff,
      { ...preview.target, expectedActorID: fresh.x.f.manager.id, operationKey: randomUUID() },
      reader,
      403,
    );
    console.log(
      "PASS pending on first read, existing confirmation, scoped employee and owner-only preview",
    );
    const leaked = await exerciseDeliveryBrowser.staffSwitch(owner, reader, freshID);
    const legacyPreview = await get(staff + "/workspace?caseID=" + oldID, legacy);
    await post(staff, { ...legacyPreview.target, operationKey: randomUUID() }, legacy);
    await exerciseDeliveryBrowser.staff(owner, freshID, server.restart);
    assert.equal((await get(url, owner)).items.length, 3);
    await exerciseDeliveryBrowser.legacy({ cookie: old.headers.get("cookie")! }, oldID);
    const { registerCapacity, reserveResources, confirmArrangement } =
      await import("../../src/server/delivery/resources");
    const booked = await resourceFixture(p, db);
    await registerCapacity(p, booked.manager, booked.capacity());
    const start = Date.now() + 3600000;
    await reserveResources(p, booked.manager, booked.reserve(start, start + 60000));
    const appointment = () =>
      get(customer + "/workspace?caseID=" + booked.source.caseID, {
        cookie: "hua-customer=" + booked.customer.token,
      });
    assert.equal((await appointment()).items[0].schedule, null);
    await confirmArrangement(p, booked.manager, booked.confirm(2));
    assert.equal((await appointment()).items[0].schedule, null);
    await db.query(
      "CREATE TABLE fixture_delivery_clearance(id serial PRIMARY KEY,item_id integer,body text,signature text)",
    );
    await releaseFixture(p, db, booked, "verified", booked.f.at(26));
    const schedule = (await appointment()).items[0].schedule;
    assert.equal(schedule.location, "Shanghai service desk");
    assert.equal(schedule.customerConditions, "Bring the original appointment slip");
    assert.deepEqual(Object.keys(schedule).sort(), [
      "customerConditions",
      "endsAt",
      "executor",
      "location",
      "startsAt",
    ]);
    const x = await resourceFixture(p, db, "execution");
    const { f, manager, source } = x;
    const { caseID } = source;
    const customerID = x.customer.account.id;
    const progress = () => readCaseProgress(p, manager, caseID);
    const initial = await progress();
    const [, replaced] = initial.items;
    const common = {
      protocol: "delivery-amendment-v1",
      ...source,
      previousFingerprint: source.contractFingerprint,
      expectedActorID: f.operator.id,
    };
    const line = structuredClone(x.body.quote.lines[1]);
    line.serviceWindow.startsAt = f.at(3);
    line.clientLineKey = randomUUID();
    const draft = () =>
      draftAmendment(p, f.actor, {
        ...common,
        operationKey: randomUUID(),
        action: "draft",
        reason: "PRIVATE change",
        quote: { ...x.body.quote, lines: [line] },
        mapping: initial.items.map((i) => ({
          itemID: i.itemID,
          lineId: i.lineId,
          expectedItemRevision: 1,
          expectedDecisionRevision: 0,
          ...(i.itemID === replaced.itemID
            ? { action: "replace", clientLineKey: line.clientLineKey }
            : { action: "keep" }),
        })),
      });
    const a = await draft();

    const prepare = async (d: typeof a, previousFingerprint = common.previousFingerprint) => {
      const target = {
        ...common,
        previousFingerprint,
        amendmentID: d.amendmentID,
        fingerprint: d.fingerprint,
      };
      await submitAmendment(p, f.actor, {
        ...target,
        action: "submit",
        operationKey: randomUUID(),
        expectedRevision: 1,
      });
      const info = await readAmendment(p, manager, caseID, d.amendmentID);
      await reviewAmendment(p, manager, {
        ...target,
        action: "review",
        operationKey: randomUUID(),
        expectedRevision: 2,
        expectedActorID: f.manager.id,
        decision: "approved",
        selfReview: false,
        reason: "PRIVATE reviewed",
        confirmations: info.review!.required,
      });
      return { ...target, action: "send", operationKey: randomUUID(), expectedRevision: 3 };
    };
    const sent = await prepare(a);

    const cookie = { cookie: "hua-customer=" + x.customer.token };
    const workspace = customer + "/workspace?caseID=" + caseID;
    await get(workspace, owner, 401);
    await get(workspace, { cookie: old.headers.get("cookie")! }, 404);
    assert.deepEqual((await get(workspace, cookie)).amendments, []);
    await sendAmendment(p, f.actor, sent);
    const proposal = (await get(workspace, cookie)).amendments[0];
    assert.equal(proposal.canConfirm, false);
    const change = {
      ...proposal.target,
      action: "confirm",
      operationKey: randomUUID(),
      explicit: true,
    };
    await post(customer + "/workspace", change, cookie, 403);
    await post(customer + "/workspace", change, owner, 401);
    const grant = async (revision: number) =>
      changeDecisionGrant(p, manager, {
        protocol: "delivery-decision-grant-v1",
        action: "grant",
        caseID,
        customerID,
        expectedActorID: f.manager.id,
        operationKey: randomUUID(),
        expectedRevision: revision,
        expectedViewRevision: 1,
        basis: "self",
        evidence: "PRIVATE verified",
        validUntil: f.at(24),
      });
    await grant(0);
    const restored = await exerciseDeliveryBrowser.reject(cookie, async () => {
      await changeDecisionGrant(p, manager, {
        protocol: "delivery-decision-grant-v1",
        action: "revoke",
        caseID,
        customerID,
        expectedActorID: f.manager.id,
        operationKey: randomUUID(),
        expectedRevision: 1,
        reason: "PRIVATE revoked before submit",
      });
    });
    await grant(2);
    const retained = await exerciseDeliveryBrowser.switchedStorage(cookie, {
      cookie: old.headers.get("cookie")!,
    });
    const available = (await get(workspace, cookie)).amendments[0];
    assert.equal(available.canConfirm, true);
    await post(
      customer + "/workspace",
      { ...change, ...available.target, explicit: false },
      cookie,
      400,
    );
    await exerciseDeliveryBrowser.customer(cookie, caseID);
    await exerciseDeliveryBrowser.delayed(cookie, async () => {}, old.customer.token);
    await exerciseDeliveryBrowser.delayed(cookie, async () => {
      await changeDecisionGrant(p, manager, {
        protocol: "delivery-decision-grant-v1",
        action: "revoke",
        caseID,
        customerID,
        expectedActorID: f.manager.id,
        operationKey: randomUUID(),
        expectedRevision: 3,
        reason: "PRIVATE authorization revoked",
      });
    });
    const after = await get(workspace, cookie);
    assert.equal(after.amendments[0].status, "confirmed");
    assert.equal(after.items.length, 4);
    assert.equal(
      (
        await db.query("SELECT count(*)::int n FROM delivery_decisions WHERE service_case_id=$1", [
          caseID,
        ])
      ).rows[0].n,
      1,
    );
    const closed = await resourceFixture(p, db);
    const closedCase = closed.source.caseID;
    const closedCookie = { cookie: "hua-customer=" + closed.customer.token };
    const closedView = () => get(customer + "/workspace?caseID=" + closedCase, closedCookie);
    await changeDecisionGrant(p, closed.manager, {
      protocol: "delivery-decision-grant-v1",
      action: "grant",
      caseID: closedCase,
      customerID: closed.customer.account.id,
      expectedActorID: closed.f.manager.id,
      operationKey: randomUUID(),
      expectedRevision: 0,
      expectedViewRevision: 1,
      basis: "self",
      evidence: "PRIVATE verified",
      validUntil: closed.f.at(24),
    });
    const item = (await closedView()).items[0];
    await post(
      customer,
      {
        ...item.target,
        protocol: "delivery-decision-v1",
        operationKey: randomUUID(),
        choice: "cancel",
        acceptCompleted: item.done,
        cancelRemaining: item.remaining,
        explicit: true,
        reason: "PRIVATE cancelled",
      },
      closedCookie,
    );
    const { closeCase } = await import("../../src/server/delivery/case-progress");
    const progressDigest = (await readCaseProgress(p, closed.manager, closedCase)).progressDigest;
    await closeCase(p, closed.manager, {
      ...closed.source,
      protocol: "delivery-close-v1",
      expectedActorID: closed.f.manager.id,
      operationKey: randomUUID(),
      progressDigest,
      aftercare: "PRIVATE archive",
    });
    const stage = (await closedView()).stage;
    assert.deepEqual(
      { leaked, restored, retained, stage },
      { leaked: [false, false], restored: true, retained: false, stage: "cancelled" },
    );
    console.log(
      "PASS staff identity, definite denial, customer storage cleanup, derived closure stage",
    );
    console.log(
      "PASS both portal tracks, publication, explicit consent, keyboard, narrow layout, two tabs, conflict and exact retry",
    );
  } finally {
    await server?.close();
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);
