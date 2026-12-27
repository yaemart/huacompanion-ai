import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { financePreflight } from "../helpers/finance-preflight.mjs";
import {
  acceptanceBase,
  acceptanceServer,
  acceptancePost,
} from "../helpers/customer-acceptance-server";
import { entryBrowserDriver, type EntryBrowser } from "../helpers/inquiry-entry-browser-driver";
await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-outflow-customer");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { accessFixture } = await import("../helpers/finance-outflow-access");
    const f = await accessFixture(p, db, "个人自费租车");
    const { caseID, independent, x } = f.a.f;
    const id = f.expectedCustomerID;
    const h = { cookie: f.a.f.headers.get("cookie")! };
    const root = "/api/business/customer/finance";
    const get = (service = caseID, who = id, headers = h) =>
      fetch(acceptanceBase + root + "/overview?caseID=" + service + "&expectedCustomerID=" + who, {
        headers,
      });
    const view = async () => {
      const r = await get();
      assert.equal(r.status, 200);
      assert.match(r.headers.get("cache-control") ?? "", /no-store/);
      return r.json();
    };
    server = await acceptanceServer();
    await server.restart();
    await f.customerGrant("view-funds", 0);
    assert.equal((await view()).refundSources, undefined);
    await f.customerGrant("request-refund", 1);
    const initial = await view();
    assert.equal(
      initial.refundSources?.length,
      1,
      "only the customer's proven payment is selectable",
    );
    const privateKeys =
      /paymentKey|allocationKey|destinationRef|merchantAccount|commission|privateCost|evidenceRef|payerRef|personID|beneficiaryRef|staffID|aftercareKey/i;
    assert.doesNotMatch(JSON.stringify(initial), privateKeys);
    console.log("PASS own refund sources require a separate grant");
    const wait = async (b: EntryBrowser, s: string) =>
      b.until(
        async () =>
          (await b.evaluate("!!document.querySelector(" + JSON.stringify(s) + ")")) === true,
      );
    async function open(b: EntryBrowser, headers = h, width = 375, lang = "zh") {
      await b.send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 820,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await b.send("Network.setCookie", {
        url: acceptanceBase,
        name: "hua-customer",
        value: headers.cookie.split("=")[1],
      });
      await b.send("Page.navigate", { url: acceptanceBase + "/" + lang + "/account" });
      await wait(b, "[data-public-plan]");
    }
    const key = async (b: EntryBrowser, s: string) => {
      await wait(b, s);
      await b.evaluate("document.querySelector(" + JSON.stringify(s) + ").focus()");
      for (const type of ["keyDown", "keyUp"])
        await b.send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
          ...(type === "keyDown" ? { text: "\r" } : {}),
        });
    };
    const count = async (action: string) =>
      Number(
        (
          await db.query("SELECT count(*) FROM finance_outflows WHERE case_id=$1 AND action=$2", [
            caseID,
            action,
          ])
        ).rows[0].count,
      );
    const request = "[data-refund-request]";
    const agree = "[data-refund-agree]";
    const section = "[data-refunds]";
    const slot = "hua-funds:v1:" + id + ":" + caseID;
    const { businessCustomer } = await import("../helpers/customer-business-fixture");
    const old = await businessCustomer(p, false);
    await p.create({
      collection: "customer-inquiry-links",
      data: {
        customer: old.account.id,
        inquiry: x.f.own.inquiry.id,
        verificationReason: "Historical view",
        verifiedAt: new Date().toISOString(),
        active: true,
        verifiedBy: f.a.f.admin.id,
        dedupe: randomUUID(),
      },
      overrideAccess: true,
    });
    const history = { cookie: "hua-customer=" + old.token };
    const limited = await (await get(caseID, old.account.id, history)).json();
    assert.equal(limited.refunds, undefined);
    assert.equal(limited.refundSources, undefined);
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { signedOutflows } = await import("../../src/server/finance/outflow-history");
    const { refundCommand, financeCommand } = await import("../../src/server/finance/commands");
    const { digestOutflow } = await import("../../src/lib/finance/digest");
    const { parseOutflow } = await import("../../src/lib/finance/outflow-protocol");
    const { decisionSeal } = await import("../../src/server/delivery/decision-transaction");
    async function replay(input: { operationKey: string; action: string }) {
      const res = await acceptancePost(root, input, h);
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        action: input.action,
        operationKey: input.operationKey,
        resultCode: "recorded",
      });
    }
    const stale = {
      protocol: "customer-refund-v1",
      action: "request-refund",
      expectedCustomerID: id,
      caseID,
      expectedCaseRevision: initial.expectedCaseRevision,
      operationKey: randomUUID(),
      token: initial.refundSources[0].token,
      amountMinor: 30,
      reason: "Private test",
    };
    for (const patch of [
      { amountMinor: 101 },
      { expectedCustomerID: old.account.id },
      { destinationRef: randomUUID() },
      { token: "0".repeat(64) },
    ]) {
      assert.notEqual((await acceptancePost(root, { ...stale, ...patch }, h)).status, 200);
    }
    assert.equal(await count("request-refund"), 0);
    const click = async (b: EntryBrowser, s: string) => {
      await wait(b, s);
      await b.evaluate("document.querySelector(" + JSON.stringify(s) + ").click()");
    };
    await entryBrowserDriver(async (b) => {
      await open(b, history, 1280, "en");
      assert.equal(await b.evaluate("!!document.querySelector('[data-refunds]')"), false);
      await open(b);
      assert.equal(
        await b.evaluate("!!document.querySelector('[data-refund-request]')"),
        true,
        "scoped portal exposes a refund request",
      );
      await key(b, section + " summary");
      assert.equal(
        await b.evaluate(
          `(()=>{const form=document.querySelector('[data-refund-request]');form.elements.amount.value='0.30';form.elements.reason.value='Private test';return form.checkValidity()})()`,
        ),
        true,
      );
      await b.evaluate(`window.posts=0;
const original=window.fetch;
window.fetch=async(...args)=>{
const r=await original(...args);
if(String(args[0]).includes("/finance/receipt?"))throw Error("receipt offline");
if(args[0]==="/api/business/customer/finance"&&args[1]?.method==="POST"){
window.posts++;
if(r.ok)throw Error("lost after commit");
}
return r;
}`);
      await key(b, request + " button");
      await b.until(async () => (await count("request-refund")) === 1);
      await b.until(
        async () =>
          (await b.evaluate(
            "document.querySelector('[data-customer-funds]')?.innerText.includes('结果待核实')",
          )) === true,
      );
      assert.equal(
        await b.evaluate("!!document.querySelector('[data-refunds],[data-funds-coverage]')"),
        false,
      );
      const pending = String(
        await b.evaluate("sessionStorage.getItem(" + JSON.stringify(slot) + ")"),
      );
      assert.deepEqual(Object.keys(JSON.parse(pending)).sort(), ["action", "operationKey"]);
      await b.evaluate("window.fetch=original");
      await key(b, "[data-customer-funds]>button");
      await wait(b, "[data-refund-status=requested]");
      assert.equal(await b.evaluate("window.posts"), 1);
      await b.send("Emulation.setDeviceMetricsOverride", {
        width: 1366,
        height: 820,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await b.evaluate(
        "sessionStorage.setItem(" +
          JSON.stringify(slot) +
          "," +
          JSON.stringify(pending) +
          ");window.fetch=async(...a)=>{if(String(a[0]).includes('/finance/receipt?'))throw Error('offline');return original(...a)}",
      );
      await key(b, section + " header button");
      await b.until(
        async () =>
          (await b.evaluate(
            "document.querySelector('[data-customer-funds]')?.innerText.includes('结果待核实')",
          )) === true,
      );
      await b.evaluate("window.fetch=original");
      await key(b, "[data-customer-funds]>button");
      await wait(b, "[data-refund-status=requested]");
      assert.equal(await b.evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
      assert.equal((await acceptancePost(root, stale, h)).status, 409);
      const same = { ...stale, operationKey: JSON.parse(pending).operationKey };
      await replay(same);
      for (const payload of [
        { ...same, reason: "Changed" },
        { ...same, amountMinor: 29 },
        { ...same, token: "0".repeat(64) },
      ]) {
        assert.equal((await acceptancePost(root, payload, h)).status, 409);
      }
      assert.equal(await count("request-refund"), 1);
      console.log("PASS narrow keyboard, lost POST, original key only and stale request");
      const saved = await financeStorage(p, true, (ctx) => signedOutflows(ctx, caseID));
      const row = saved.at(-1)!;
      const requestCmd = row.cmd;
      assert.ok(requestCmd.action === "request-refund");
      const { entries, aftercareKey, aftercareRevision, basisDigest, refundTermsVersion } =
        requestCmd;
      const entry = entries[0];
      assert.ok(entry.kind === "installment");
      await f.a.grant(Number(independent.id), "propose-refund", 3);
      const propose = async (version: number) => {
        const cmd = {
          ...f.base,
          action: "propose-refund",
          entries,
          aftercareKey,
          aftercareRevision,
          basisDigest,
          refundTermsVersion,
          planVersion: version,
          expiresAt: x.f.at(1),
          expectedActorID: independent.id,
          objectID: row.objectID,
          expectedRevision: version,
          operationKey: randomUUID(),
        };
        const assessment = {
          reason: "partial",
          communication: "INTERNAL NOTE",
          pending: null,
          items: [
            {
              origin: entry.lineId,
              retainedMinor: 20,
              refundableFeeMinor: 5,
              nonRefundableFeeMinor: 10,
              evidenceRef: randomUUID(),
            },
          ],
        };
        const signature = decisionSeal(p, "refund-assessment-v1", [
          digestOutflow(parseOutflow(cmd)),
          assessment,
        ]);
        await refundCommand(p, { kind: "staff", user: independent }, cmd, {
          assessment,
          signature,
        });
      };
      await propose(1);
      const before = await view();
      assert.equal(before.refunds[0].status, "proposed");
      assert.equal(before.refunds[0].agreement, undefined);
      assert.doesNotMatch(JSON.stringify(before), privateKeys);
      assert.ok(!JSON.stringify(before).includes("INTERNAL NOTE"));
      const grant = await f.customerGrant("agree-refund", 2);
      await open(b, h, 1366, "en");
      await wait(b, agree + " button:disabled");
      assert.equal(
        await b.evaluate("document.querySelector('[data-refund-agree] input').checked"),
        false,
      );
      assert.match(
        String(await b.evaluate("document.querySelector('[data-refunds]').innerText")),
        /Refundable fees/,
      );
      await click(b, agree + " input");
      await propose(2);
      await key(b, agree + " button:enabled");
      await b.until(
        async () =>
          (await b.evaluate(
            "document.querySelector('[data-customer-funds]')?.innerText.includes('Details or access changed')",
          )) === true,
      );
      await wait(b, agree + " button:disabled");
      assert.equal(await count("agree-refund"), 0);
      const active = await view();
      const decision = {
        ...stale,
        action: "agree-refund",
        operationKey: randomUUID(),
        agree: true,
        token: active.refunds[0].agreement,
      };
      const consent = {
        protocol: decision.protocol,
        action: decision.action,
        expectedCustomerID: id,
        caseID,
        expectedCaseRevision: decision.expectedCaseRevision,
        operationKey: decision.operationKey,
        token: decision.token,
        agree: true,
      };
      assert.equal((await acceptancePost(root, { ...consent, agree: false }, h)).status, 400);
      await financeCommand(p, f.a.f.boss, {
        protocol: "finance-v1",
        expectedActorID: f.a.f.boss.id,
        caseID,
        expectedCaseRevision: initial.expectedCaseRevision,
        action: "revoke-customer",
        targetCustomerID: id,
        grantRevision: 3,
        grantID: grant.objectID,
        operationKey: randomUUID(),
        reason: "withdraw",
      });
      assert.equal((await acceptancePost(root, consent, h)).status, 403);
      await f.customerGrant("agree-refund", 4);
      assert.equal((await acceptancePost(root, consent, h)).status, 409);
      console.log("PASS independent consent, revised terms reset and revoked choice stays invalid");
      await open(b, h, 1280);
      await wait(b, agree + " button:disabled");
      const peer = await b.openPeer!();
      await open(peer, h, 390);
      await wait(peer, agree + " button:disabled");
      await click(peer, agree + " input");
      await peer.evaluate(`const previous=window.fetch;
window.fetch=async(...args)=>{
const response=await previous(...args);
if(args[0]==="/api/business/customer/finance"&&args[1]?.method==="POST"&&response.ok){
window.accepted=JSON.parse(args[1].body);
await new Promise(resolve=>window.resume=resolve);
}
return response;
}`);
      await key(peer, agree + " button:enabled");
      await peer.until(async () => (await peer.evaluate("!!window.resume")) === true);
      const accepted = JSON.parse(String(await peer.evaluate("JSON.stringify(window.accepted)")));
      await replay(accepted);
      assert.equal(
        (await acceptancePost(root, { ...accepted, token: consent.token }, h)).status,
        409,
      );
      await peer.evaluate("window.dispatchEvent(new Event('blur'))");
      await peer.until(
        async () => (await peer.evaluate("!document.querySelector('[data-public-plan]')")) === true,
      );
      await peer.evaluate("window.resume()");
      await peer.until(
        async () =>
          (await peer.evaluate("!sessionStorage.getItem(" + JSON.stringify(slot) + ")")) === true,
      );
      assert.equal(await peer.evaluate("!!document.querySelector('[data-refunds]')"), false);
      await b.send("Page.bringToFront");
      await wait(b, "[data-refund-status=agreed]");
      assert.equal(await count("agree-refund"), 1);
      assert.equal(await b.evaluate("!!document.querySelector('[data-refund-agree]')"), false);
      await b.send("Network.setCookie", {
        url: acceptanceBase,
        name: "hua-customer",
        value: old.token,
      });
      await b.evaluate(
        "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
      );
      await wait(b, "[data-public-plan]");
      await b.until(
        async () =>
          (await b.evaluate(
            "!!document.querySelector('[data-public-plan]')&&!document.querySelector('[data-refunds]')",
          )) === true,
      );
      console.log("PASS two tabs, late response, identity change and read-only linked history");
    });
    const { businessGrant } = await import("../helpers/customer-business-fixture");
    const reception = await accessFixture(p, db, "三名访客 · 两晚接待");
    const company = { cookie: reception.a.f.headers.get("cookie")! };
    const corporateID = reception.expectedCustomerID;
    const visitID = reception.base.caseID;
    await reception.customerGrant("view-funds", 0);
    const others = await Promise.all([businessCustomer(p), businessCustomer(p)]);
    const visitors = [
      { id, headers: h },
      ...others.map((g) => ({ id: g.account.id, headers: { cookie: "hua-customer=" + g.token } })),
    ];
    for (const visitor of visitors) {
      await businessGrant(p, reception.a.f.admin, visitor.id, "service-case", visitID);
      const shared = await get(visitID, visitor.id, visitor.headers);
      assert.equal(shared.status, 200);
      const content = await shared.json();
      assert.equal(content.refunds, undefined);
      assert.equal(content.refundSources, undefined);
      assert.equal(content.coverage, undefined);
      assert.equal(content.lines[0].label, "三名访客 · 两晚接待");
      if (visitor.id !== id)
        assert.notEqual((await get(caseID, visitor.id, visitor.headers)).status, 200);
    }
    assert.notEqual((await get(caseID, corporateID, company)).status, 200);
    assert.notEqual((await get(caseID, id, company)).status, 200);
    await entryBrowserDriver(async (b) => {
      await open(b, company, 1440);
      await b.until(
        async () => (await b.evaluate("document.body.innerText.includes('两晚接待')")) === true,
      );
      assert.doesNotMatch(
        String(await b.evaluate("document.body.innerText")),
        /个人自费租车|Private test|佣金|INTERNAL NOTE/,
      );
    });
    const repeat = await accessFixture(p, db, "第二批接待");
    await businessGrant(p, repeat.a.f.admin, corporateID, "service-case", repeat.base.caseID);
    const repeatRead = await get(repeat.base.caseID, corporateID, company);
    assert.equal(repeatRead.status, 200);
    const second = await repeatRead.json();
    assert.equal(second.coverage, undefined);
    assert.equal(second.refunds, undefined);
    assert.equal(second.refundSources, undefined);
    assert.notEqual((await get(repeat.base.caseID, id, h)).status, 200);
    console.log("PASS three guests, two-night company stay, private rental and fresh repeat order");
    const { gateFixture } = await import("../helpers/finance-gate-fixture");
    const { confirmQuoteV3 } = await import("../../src/server/customer/quote-v3-confirm");
    const { sql } = await import("@payloadcms/db-postgres");
    const { recordWork } = await import("../../src/server/delivery/execution");
    const original = await view();
    const unchanged = async () => assert.deepEqual(await view(), original);
    const label = "个人租车加时两小时";
    const payer = { id, principal: f.a.f.principal };
    const grantAddOn = async (add: typeof f.a.f) => {
      for (const capability of ["view", "confirm-quote"] as const)
        await businessGrant(p, add.admin, id, "service-case", add.caseID, capability);
    };
    const unsigned = async (service: number) => {
      const counts = await db.query(
        "SELECT (SELECT count(*) FROM delivery_items WHERE service_case_id=$1) items,(SELECT count(*) FROM finance_term_bindings b JOIN finance_terms t ON t.id=b.terms_id WHERE t.case_id=$1) terms",
        [service],
      );
      assert.deepEqual(counts.rows[0], { items: "0", terms: "0" });
      await unchanged();
    };
    const expired = new Error("expired offer checked");
    await assert.rejects(
      gateFixture(p, db, "extension", {
        payer,
        label,
        expiresInMs: 10000,
        beforeConfirm: async (add, cmd) => {
          await grantAddOn(add);
          await db.query(
            "SELECT pg_sleep(greatest(0,extract(epoch FROM expires_at-clock_timestamp())+0.1)) FROM service_quotes WHERE id=$1",
            [cmd.quote],
          );
          await assert.rejects(confirmQuoteV3(p, payer.principal, cmd));
          await unsigned(add.caseID);
          throw expired;
        },
      }),
      (e) => e === expired,
    );
    const ext = await gateFixture(p, db, "extension", {
      payer,
      label,
      beforeConfirm: async (add, cmd) => {
        await grantAddOn(add);
        await assert.rejects(confirmQuoteV3(p, payer.principal, { ...cmd, agree: false }));
        await assert.rejects(confirmQuoteV3(p, reception.a.f.principal, cmd));
        await unsigned(add.caseID);
      },
    });
    const aid = ext.a.f.caseID;
    assert.notEqual((await get(aid, corporateID, company)).status, 200);
    assert.equal(ext.a.plan.lines[0].amountMinor, 20000);
    const booking = await ext.book(7200000);
    await booking.wait();
    await assert.rejects(ext.start(), { status: 409 });
    const money = await ext.a.pay(20000);
    const allocation = await ext.a.command(money, ext.a.part(0, 0, 20000));
    const registered = await ext.a.send(allocation);
    assert.deepEqual(await ext.a.send(allocation), registered);
    const blocked = await gateFixture(p, db, "extension", {
      payer,
      label,
      beforeConfirm: grantAddOn,
    });
    const unconfirmed = await blocked.a.pay(20000);
    await blocked.a.send(await blocked.a.command(unconfirmed, blocked.a.part(0, 0, 20000)));
    const reservation = await blocked.book(7200000);
    await reservation.wait();
    await financeStorage(p, false, async ({ query }) => {
      await query(
        sql`INSERT INTO finance_adjustment_blocks(root_id,reason) SELECT id,'unknown' FROM finance_payment_roots WHERE payment_id=${unconfirmed.objectID}`,
      );
    });
    await assert.rejects(blocked.start(), { status: 409 });
    await unchanged();
    assert.equal((await ext.read()).payment, "verified");
    await ext.start();
    const report = {
      ...ext.execution(4),
      unit: "minute",
      amount: 120,
      performedAt: new Date().toISOString(),
      goal: "achieved",
      summary: "租车加时",
      complete: true,
      actionTaken: "Fictional extension",
      evidence: "Private receipt",
    };
    const recorded = await recordWork(p, ext.a.f.actor, report);
    assert.deepEqual(await recordWork(p, ext.a.f.actor, report), recorded);
    await assert.rejects(recordWork(p, ext.a.f.actor, { ...report, operationKey: randomUUID() }));
    await unchanged();
    console.log(
      "PASS T25 independent two-hour extension, expiry, refusal, payment review, single charge and report",
    );
    const { attemptFixture } = await import("../helpers/finance-refund-attempts");
    const surplus = await attemptFixture(p, db);
    const partial = await surplus.approve(0, 3000, true);
    const extra = await partial.part(0);
    await surplus.execute(extra.start(4));
    const receipt = await extra.evidence(5);
    await surplus.execute(receipt.record);
    await surplus.review(receipt.verify);
    const surplusHeaders = { cookie: surplus.a.f.headers.get("cookie")! };
    const customer = surplus.a.f.body.expectedCustomerID;
    const surplusCase = surplus.a.f.caseID;
    const remaining = await (await get(surplusCase, customer, surplusHeaders)).json();
    const available = remaining.refundSources.find(
      (v: { lineId: string | null }) => v.lineId === null,
    );
    assert.equal(available.limitMinor, "7000");
    const next = {
      ...stale,
      caseID: surplusCase,
      expectedCustomerID: customer,
      expectedCaseRevision: remaining.expectedCaseRevision,
      token: available.token,
      amountMinor: 7000,
      operationKey: randomUUID(),
    };
    assert.equal((await acceptancePost(root, next, surplusHeaders)).status, 200);
    const flow = await attemptFixture(p, db, "hundred");
    const batch = await flow.approve(3000, 0);
    const part = await batch.part(0);
    const who = flow.a.f.body.expectedCustomerID;
    const headers = { cookie: flow.a.f.headers.get("cookie")! };
    await flow.execute(part.start(4));
    await entryBrowserDriver(async (b) => {
      await open(b, headers, 1400, "en");
      await wait(b, "[data-refund-status=processing]");
      await flow.execute(part.unknown(5));
      const original = await financeStorage(
        p,
        true,
        async (ctx) =>
          (await signedOutflows(ctx, flow.a.f.caseID)).find(
            (r) => r.cmd.action === "request-refund",
          )!.cmd,
      );
      const pendingKey = JSON.stringify("hua-funds:v1:" + who + ":" + flow.a.f.caseID);
      const pending = JSON.stringify({
        action: original.action,
        operationKey: original.operationKey,
      });
      await b.evaluate(`sessionStorage.setItem(${pendingKey},${JSON.stringify(pending)});
        const realFetch=window.fetch;
        window.offline=true;
        window.writes=0;
        window.fetch=async(...args)=>{
          if(args[1]?.method==="POST")window.writes++;
          if(window.offline && String(args[0]).includes("/finance/receipt?"))throw Error("offline");
          return realFetch(...args);
        }`);
      await key(b, "[data-refunds] header button");
      await b.until(
        async () =>
          (await b.evaluate(
            "document.querySelector('[data-customer-funds]')?.innerText.includes('Result unknown')",
          )) === true,
      );
      assert.equal(await b.evaluate("!!document.querySelector('[data-refunds]')"), false);
      await b.evaluate("window.offline=false");
      await key(b, "[data-customer-funds]>button");
      await wait(b, "[data-refund-status=unknown]");
      assert.equal(await b.evaluate("sessionStorage.getItem(" + pendingKey + ")"), null);
      assert.equal(await b.evaluate("window.writes"), 0);
      assert.equal(
        await b.evaluate("!!document.querySelector('[data-refund-request]')"),
        false,
        "unknown original must not offer a second application",
      );
      const summary = await (await get(flow.a.f.caseID, who, headers)).text();
      assert.doesNotMatch(summary, privateKeys);
      assert.ok(!summary.includes(part.attemptKey) && !summary.includes(part.hold.destinationRef));
      const proof = await part.evidence(6);
      await flow.execute(proof.record);
      await key(b, "[data-refunds] header button");
      await wait(b, "[data-refund-status=recorded]");
      await flow.review(proof.verify);
      await key(b, "[data-refunds] header button");
      await wait(b, "[data-refund-status=verified]");
      assert.equal(
        await b.evaluate(
          "document.querySelector('[data-refund-status=verified]').innerText.includes('At the time of assessment')",
        ),
        true,
      );
      assert.match(
        String(
          await b.evaluate("document.querySelector('[data-refund-status=verified]').innerText"),
        ),
        /Verified CNY 30.00/,
      );
      assert.equal(await b.evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
    });
    console.log(
      "PASS original requests and agreements replay once, remaining surplus uses registered source, amounts dated",
    );
    console.log(
      "PASS desktop status checks from processing through channel unknown and independent verification",
    );
  } finally {
    await server?.close();
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);
