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
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { financeTermsFixture } = await import("../helpers/finance-terms-fixture");
    const { businessCustomer } = await import("../helpers/customer-business-fixture");
    const f = await financeTermsFixture(p, db);
    const fresh = await f.prepare(0);
    await fresh.send();
    const customerID = f.body.expectedCustomerID;
    const h = { cookie: f.headers.get("cookie")! };
    const root = "/api/business/customer/finance";
    const path = (caseID: number, id: number) =>
      root + "/overview?caseID=" + caseID + "&expectedCustomerID=" + id;
    const get = (caseID: number, id: number, headers = h) =>
      fetch(acceptanceBase + path(caseID, id), { headers });
    server = await acceptanceServer();
    await server.restart();
    const r = await get(f.caseID, customerID);
    assert.equal(r.status, 200, "F18 public plan requires only the existing case grant");
    assert.match(r.headers.get("cache-control") ?? "", /no-store/);
    const view = await r.json();
    assert.ok(view.joint);
    assert.equal(view.lines.length, 3);
    assert.equal(view.coverage, undefined);
    assert.doesNotMatch(
      JSON.stringify(view),
      /payerRef|reference|privateCost|merchantAccountID|staffID|evidenceEvent|personID/i,
    );
    assert.notEqual((await get(f.caseID, customerID + 1)).status, 200);
    const legacy = await businessCustomer(p, false);
    await p.create({
      collection: "customer-inquiry-links",
      data: {
        customer: legacy.account.id,
        inquiry: f.x.f.own.inquiry.id,
        active: true,
        verifiedBy: f.admin.id,
        verifiedAt: new Date().toISOString(),
        verificationReason: "Historical view",
        dedupe: randomUUID(),
      },
    });
    const oldHeaders = { cookie: "hua-customer=" + legacy.token };
    const old = await get(f.caseID, legacy.account.id, oldHeaders);
    assert.equal(old.status, 200);
    const limited = await old.json();
    assert.equal(limited.joint, undefined);
    assert.equal(limited.coverage, undefined);
    assert.equal(limited.lines.length, 3);
    console.log("PASS FIN03 scoped public plan, linked history is read-only");
    const wait = async (b: EntryBrowser, selector: string) => {
      console.log("Check UI", selector);
      await b.until(
        async () =>
          (await b.evaluate("!!document.querySelector(" + JSON.stringify(selector) + ")")) === true,
      );
    };
    async function open(b: EntryBrowser, headers: typeof h, width: number, locale = "zh") {
      await b.send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 850,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await b.send("Network.setCookie", {
        url: acceptanceBase,
        name: "hua-customer",
        value: headers.cookie.split("=")[1],
      });
      await b.send("Page.navigate", { url: acceptanceBase + "/" + locale + "/account" });
      await wait(b, "[data-customer-funds]");
      assert.equal(await b.evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
    }
    await entryBrowserDriver(async (b) => {
      await open(b, oldHeaders, 390, "en");
      assert.equal(await b.evaluate("!!document.querySelector('[data-joint]')"), false);
      await wait(b, "[data-public-plan]");
    });
    await entryBrowserDriver(async (b) => {
      await open(b, h, 1440);
      await b.click("查看报价");
      await wait(b, "[data-joint]");
      assert.equal(await b.evaluate("document.querySelector('[data-joint] input').checked"), false);
      await b.evaluate("document.querySelector('[data-joint] input').focus()");
      await b.send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: " ",
        code: "Space",
        windowsVirtualKeyCode: 32,
      });
      await b.send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: " ",
        code: "Space",
        windowsVirtualKeyCode: 32,
      });
      await wait(b, "[data-joint] button:enabled");
      await b.evaluate("document.querySelector('[data-joint] button').click()");
      await b.until(
        async () =>
          (await db.query("SELECT 1 FROM finance_term_bindings WHERE quote_id=$1", [fresh.quote]))
            .rowCount === 1,
      );
    });
    console.log("PASS FIN03 joint confirmation by keyboard in customer portal");
    const { financeCommand } = await import("../../src/server/finance/commands");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const cookie = (v: typeof f) => ({ cookie: v.headers.get("cookie")! });
    const click = async (b: EntryBrowser, selector: string) => {
      await wait(b, selector);
      await b.evaluate("document.querySelector(" + JSON.stringify(selector) + ").click()");
    };
    const lost = async (b: EntryBrowser, url: string) => {
      await b.evaluate(`(()=>{const original=window.fetch;window.submitted=[];window.fetch=async(...args)=>{
const r=await original(...args);
if(args[0]===${JSON.stringify(url)}&&args[1]?.method==="POST") {
window.submitted.push(args[1].body);
if(r.ok&&window.submitted.length===1)throw Error("Simulated lost response");
}
return r;};})()`);
    };
    const { itemizeConfirmedQuote } = await import("../../src/server/delivery/itemize");
    const g = await financeTermsFixture(p, db);
    const { x, caseID, boss, independent } = g;
    const q = x.quote;
    await itemizeConfirmedQuote(p, g.actor, {
      protocol: "delivery-itemize-v1",
      caseID,
      quoteID: q.id,
      quoteRevision: q.revision,
      contractFingerprint: q.contractFingerprint,
      expectedActorID: g.actor.id,
      expectedCaseRevision: await g.revision(),
      operationKey: randomUUID(),
    });
    const terms = {
      protocol: "finance-terms-v1",
      caseID,
      quoteID: q.id,
      quoteRevision: q.revision,
      contractFingerprint: q.contractFingerprint,
      effectiveFingerprint: q.contractFingerprint,
      currency: q.currency,
      totalMinor: q.totalMinor,
      lines: g.lines.map(({ clientLineKey, ...line }, i) => {
        assert.equal(clientLineKey, x.body.quote.lines[i].clientLineKey);
        return { ...line, sourceVersion: q.revision, lineId: q.lines[i].lineId };
      }),
    };
    const base = { protocol: "finance-v1", caseID, expectedCaseRevision: await g.revision() };
    const proposal = await financeCommand(p, boss, {
      ...base,
      action: "submit-terms",
      expectedActorID: boss.id,
      objectID: null,
      expectedRevision: 0,
      operationKey: randomUUID(),
      previousVersion: 0,
      expiresAt: x.f.at(1),
      terms,
    });
    const t = (await db.query("SELECT * FROM finance_terms WHERE id=$1", [proposal.objectID]))
      .rows[0];
    await financeCommand(p, independent, {
      ...base,
      action: "approve-terms",
      expectedActorID: independent.id,
      operationKey: randomUUID(),
      objectID: t.id,
      expectedRevision: t.version,
      termsVersion: t.version,
      termsDigest: t.terms_digest,
      effectiveFingerprint: q.contractFingerprint,
      jointDigest: t.joint_digest,
    });
    await entryBrowserDriver(async (b) => {
      await open(b, cookie(g), 390);
      await wait(b, "[data-supplement] button:disabled");
      await lost(b, root);
      await click(b, "[data-supplement] input");
      await click(b, "[data-supplement] button:enabled");
      await b.until(
        async () =>
          (await b.evaluate(
            "document.querySelector('[data-customer-funds]')?.innerText.includes('已核对回执')",
          )) === true,
      );
      assert.equal(await b.evaluate("window.submitted.length"), 1);
      assert.equal(await b.evaluate("!!document.querySelector('[data-supplement]')"), false);
    });
    console.log("PASS FIN08 supplement recovers after lost response");
    const race = await financeTermsFixture(p, db);
    const next = await race.prepare(0);
    await next.send();
    const before = await next.row();
    const current = await (
      await get(race.caseID, race.body.expectedCustomerID, cookie(race))
    ).json();
    const request = {
      ...race.body,
      quote: next.quote,
      expectedQuoteUpdatedAt: before.updated_at.toISOString(),
      expectedQuoteFingerprint: before.contract_fingerprint,
      confirmationVersion: 3,
      ...current.joint,
      agree: true,
    };
    const route = "/api/business/customer/quote-v3";
    await entryBrowserDriver(async (b) => {
      await open(b, cookie(race), 390);
      const peer = await b.openPeer!();
      await peer.send("Page.navigate", { url: acceptanceBase + "/zh/account" });
      await wait(peer, "[data-public-plan]");
      const send = (tab: EntryBrowser) =>
        tab.evaluate(
          `fetch("${route}",{method:"POST",headers:{"Content-Type":"application/json","X-Quote-Confirmation-Session":"${current.sessionBinding}"},
body:JSON.stringify(${JSON.stringify({ ...request, key: randomUUID() })})}).then(r=>r.status)`,
        );
      const statuses = await Promise.all([send(b), send(peer)]);
      assert.deepEqual(statuses.sort(), [200, 409]);
    });
    console.log("PASS FIN03 two tabs, one binding");
    const stale = await financeTermsFixture(p, db);
    await (await stale.prepare(0)).send();
    await entryBrowserDriver(async (b) => {
      await open(b, cookie(stale), 390);
      await b.click("查看报价");
      await click(b, "[data-joint] input");
      await (await stale.prepare(1)).send();
      await click(b, "[data-joint] button:enabled");
      await wait(b, ".quote-recovery button:not([hidden]):enabled");
      await b.click("核对新版报价");
      await wait(b, "[data-joint] input");
      const consentAfterConflict = await b.evaluate(
        "document.querySelector('[data-joint] input').checked",
      );
      assert.equal(consentAfterConflict, false);
      await lost(b, route);
      await click(b, "[data-joint] input");
      await click(b, "[data-joint] button:enabled");
      await wait(b, ".quote-recovery button:not([hidden]):enabled");
      await b.click("重试原提交");
      await wait(b, ".quote-success");
      assert.equal(
        await b.evaluate(
          "window.submitted.length===2 && window.submitted[0]===window.submitted[1]",
        ),
        true,
      );
    });
    console.log("PASS FIN08 changed plan clears consent, exact original body replay");
    const { gateFixture } = await import("../helpers/finance-gate-fixture");
    const pending = await gateFixture(p, db);
    assert.equal((await pending.book()).result.status, "pending");
    assert.equal((await pending.customer()).items[0].schedule, null);
    await entryBrowserDriver(async (b) => {
      await open(b, cookie(pending.a.f), 390);
      await click(b, "[data-delivery] [data-open]");
      await wait(b, "[data-delivery] [data-loaded]");
      const staleScheduleVisible = await b.evaluate(
        "/已确认安排|Private meeting location|Bring ticket/.test(document.body.innerText)",
      );
      assert.equal(staleScheduleVisible, false);
    });
    const historical = await businessCustomer(p, false);
    await p.create({
      collection: "customer-inquiry-links",
      data: {
        customer: historical.account.id,
        inquiry: pending.a.f.x.f.own.inquiry.id,
        active: true,
        verifiedBy: pending.a.f.admin.id,
        verifiedAt: new Date().toISOString(),
        verificationReason: "Prior service",
        dedupe: randomUUID(),
      },
    });
    await entryBrowserDriver(async (b) => {
      await open(b, { cookie: "hua-customer=" + historical.token }, 1440, "en");
      await wait(b, "[data-public-plan]");
      assert.doesNotMatch(
        String(await b.evaluate("document.body.innerText")),
        /Confirmed appointment|Private meeting location|Bring ticket/,
      );
      assert.equal(await b.evaluate("!!document.querySelector('[data-funds-coverage]')"), false);
    });
    console.log("PASS FIN04 unverified booking hides schedule on both portals");
    const { amendmentFixture } = await import("../helpers/finance-amendment-fixture");
    const amended = await amendmentFixture(p, db);
    const af = amended.a.f;
    const offer = await amended.prepare();
    await offer.approve();
    await offer.send();
    const payer = af.body.expectedCustomerID;
    const common = {
      protocol: "finance-v1",
      caseID: af.caseID,
      expectedCaseRevision: await af.revision(),
      expectedActorID: af.boss.id,
      targetCustomerID: payer,
    };
    const grants: { objectID: number }[] = [];
    for (const [grantRevision, capability] of [
      "view-funds",
      "authorize-transfer",
      "submit-payment-evidence",
    ].entries()) {
      grants.push(
        await financeCommand(p, af.boss, {
          ...common,
          action: "grant-customer",
          operationKey: randomUUID(),
          grantRevision,
          capability,
          startsAt: af.x.f.at(-1),
          expiresAt: af.x.f.at(3),
        }),
      );
    }
    const overview = async () => {
      const r = await get(af.caseID, payer, cookie(af));
      assert.equal(r.status, 200);
      return r.json();
    };
    await entryBrowserDriver(async (b) => {
      await open(b, cookie(af), 390);
      await click(b, "[data-delivery] [data-open]");
      await wait(b, "[data-amendment-plan]");
      await click(b, "[data-version=sent] [data-action=confirm]");
      await click(b, "[data-consent]");
      await click(b, "[data-submit]:enabled");
      await wait(b, "[data-version=confirmed]");
      await wait(b, "[data-funds-coverage]");
    });
    const initial = await overview();
    assert.equal(initial.transfers.choices.length, 0);
    assert.equal(initial.transfers.revocations.length, 0);
    assert.ok(initial.coverage.length);
    const paymentKey = randomUUID();
    const reference = randomUUID();
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
 SELECT ${paymentKey},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${payer}
 FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
 JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${amended.payment.objectID}`);
      await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,customer_id,source,content_digest)
 VALUES(${reference},${af.caseID},${payer},'bank',${"a".repeat(64)})`);
    });
    let publicWhilePending = false;
    const person = await overview();
    assert.equal(person.transfers.choices.length, 1);
    assert.doesNotMatch(
      JSON.stringify(person),
      /payerRef|merchantAccountID|paymentID|evidenceEvent|contentDigest|privateCost/i,
    );
    await entryBrowserDriver(async (b) => {
      await open(b, cookie(af), 390);
      await wait(b, "[data-transfer] button:disabled");
      const fill = async (selector: string, value: string) =>
        b.evaluate(
          `(()=>{const el=document.querySelector(${JSON.stringify(selector)});
Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value").set.call(el,${JSON.stringify(value)});
el.dispatchEvent(new Event("input",{bubbles:true}));})()`,
        );
      const local = (hours: number) =>
        new Date(Date.now() + hours * 3600000 - new Date().getTimezoneOffset() * 60000)
          .toISOString()
          .slice(0, 16);
      await fill("[data-transfer] [name=minor]", "100");
      await fill("[name=expiry]", local(1));
      await click(b, "[data-transfer] input[type=checkbox]");
      await click(b, "[data-transfer] button:enabled");
      await wait(b, "[data-revoke] button:disabled");
      assert.deepEqual((await overview()).coverage, initial.coverage);
      await click(b, "[data-revoke] input");
      await click(b, "[data-revoke] button:enabled");
      await b.until(
        async () =>
          (await b.evaluate(
            "!!document.querySelector('[data-transfer]')&&!document.querySelector('[data-revoke]')",
          )) === true,
      );
      await fill("[data-payment-hint] [name=minor]", "200");
      await fill("[name=paid]", local(-1));
      await fill("[name=reference]", reference);
      await fill("[name=contentDigest]", "a".repeat(64));
      await lost(b, root);
      await click(b, "[data-payment-hint] button");
      await b.until(
        async () =>
          (await b.evaluate(
            "window.submitted.length===1&&document.querySelector('[data-customer-funds]')?.innerText.includes('已核对回执')",
          )) === true,
      );
      assert.equal(
        await b.evaluate(
          "JSON.stringify(sessionStorage).includes(" + JSON.stringify(reference) + ")",
        ),
        false,
      );
      assert.equal(await b.evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
      // A real, definite refusal can arrive after the old account has left the page.
      await fill("[data-payment-hint] [name=minor]", "201");
      await fill("[name=paid]", local(-1));
      await fill("[name=reference]", randomUUID());
      await fill("[name=contentDigest]", "b".repeat(64));
      await b.evaluate(`(()=>{const original=window.fetch;window.fetch=async(...args)=>{
const r=await original(...args);
if(args[0]==="/api/business/customer/finance"&&args[1]?.method==="POST"){
const body=await r.json();window.refused=r.status;
await new Promise(resolve=>window.release=resolve);
return Response.json(body,{status:r.status});
}return r}})()`);
      await click(b, "[data-payment-hint] button");
      await b.until(
        async () => (await b.evaluate("[400,403,404,409].includes(window.refused)")) === true,
      );
      await b.evaluate("window.dispatchEvent(new Event('blur'));window.release()");
      await b.until(
        async () =>
          (await b.evaluate("!Object.keys(sessionStorage).some(k=>k.startsWith('hua-funds:'))")) ===
          true,
      );
      assert.equal(await b.evaluate("!!document.querySelector('[data-public-plan]')"), false);
      await financeCommand(p, af.boss, {
        ...common,
        expectedCaseRevision: await af.revision(),
        action: "revoke-customer",
        operationKey: randomUUID(),
        grantID: grants[0].objectID,
        grantRevision: 3,
        reason: "End funds access",
      });
      await b.evaluate(
        "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
      );
      await wait(b, "[data-public-plan]");
      assert.equal(
        await b.evaluate("!!document.querySelector('[data-transfer],[data-funds-coverage]')"),
        false,
      );
      const key = (
        await db.query(
          "SELECT operation_key FROM finance_events WHERE customer_id=$1 AND action='authorize-transfer'",
          [payer],
        )
      ).rows[0].operation_key;
      const slot = "hua-funds:v1:" + payer + ":" + af.caseID;
      await b.evaluate(`sessionStorage.setItem("${slot}",JSON.stringify({action:"authorize-transfer",operationKey:"${key}"}));
window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))`);
      await b.until(
        async () =>
          (await b.evaluate(
            "document.querySelector('[data-customer-funds]')?.innerText.includes('结果待核实')",
          )) === true,
      );
      publicWhilePending =
        (await b.evaluate("!!document.querySelector('[data-public-plan]')")) === true;
      assert.equal(
        await b.evaluate(
          "!!document.querySelector('[data-finance-write],[data-funds-coverage],[data-payment-hint],[data-transfer]')",
        ),
        false,
      );
      assert.equal(
        await b.evaluate(`JSON.parse(sessionStorage.getItem("${slot}")).operationKey`),
        key,
      );
      await b.send("Network.setCookie", {
        name: "hua-customer",
        url: acceptanceBase,
        value: legacy.token,
      });
      await b.evaluate(
        "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
      );
      await wait(b, "[data-public-plan]");
      assert.equal(
        await b.evaluate("!!document.querySelector('[data-payment-hint],[data-joint]')"),
        false,
      );
    });
    assert.equal((await overview()).coverage, undefined);
    console.log(
      "PASS FIN06 amendment, payer proof, authorization, revocation, clue, access and account changes",
    );
    const partial = await amendmentFixture(p, db, 180, false, 10000);
    const removal = await partial.prepare(true);
    await removal.approve();
    await removal.send();
    await removal.confirm(await removal.command());
    const remainder = await partial.balances();
    const part = remainder.installments[0];
    const pf = partial.a.f;
    await financeCommand(p, pf.boss, {
      protocol: "finance-v1",
      caseID: pf.caseID,
      expectedCaseRevision: await pf.revision(),
      expectedActorID: pf.boss.id,
      targetCustomerID: pf.body.expectedCustomerID,
      action: "grant-customer",
      operationKey: randomUUID(),
      grantRevision: 0,
      capability: "view-funds",
      startsAt: pf.x.f.at(-1),
      expiresAt: pf.x.f.at(3),
    });
    const retained = async () => {
      const res = await get(pf.caseID, pf.body.expectedCustomerID, cookie(pf));
      assert.equal(res.status, 200);
      const v = await res.json();
      const i = v.coverage.find(
        (r: { installmentID: string }) => r.installmentID === part.installmentID,
      );
      return i && [i.amountMinor, i.coveredMinor, i.gapMinor];
    };
    const short = await retained();
    const extra = await partial.a.pay(20000);
    await partial.a.send({
      ...(await partial.a.command(
        extra,
        partial.a.part(0, 0, 20000, part.lineRevision, part.installmentRevision),
      )),
      termsDigest: remainder.source.digest,
      termsVersion: remainder.source.version,
      effectiveFingerprint: remainder.source.plan.effectiveFingerprint,
    });
    const funded = await retained();
    const isolated = await amendmentFixture(p, db);
    const proposalOnly = await isolated.prepare();
    await proposalOnly.approve();
    await proposalOnly.send();
    const other = isolated.a.f;
    const related = await businessCustomer(p, false);
    await p.create({
      collection: "customer-inquiry-links",
      data: {
        customer: related.account.id,
        inquiry: other.x.f.own.inquiry.id,
        active: true,
        verifiedBy: other.admin.id,
        verifiedAt: new Date().toISOString(),
        verificationReason: "Read only",
        dedupe: randomUUID(),
      },
    });
    const headers = { cookie: "hua-customer=" + related.token };
    const workspace = "/api/business/customer/delivery/workspace";
    const getProposal = async () => {
      const response = await fetch(acceptanceBase + workspace + "?caseID=" + other.caseID, {
        headers,
      });
      assert.equal(response.status, 200);
      return (await response.json()).amendments[0];
    };
    const proposalView = await getProposal();
    assert.ok(proposalView.paymentPlan.length);
    const attempt = async (action: string) =>
      (
        await acceptancePost(
          workspace,
          {
            ...proposalView.target,
            operationKey: randomUUID(),
            explicit: true,
            action,
            ...(action === "confirm" && { agree: true }),
          },
          headers,
        )
      ).status;
    const confirm = await attempt("confirm");
    const decline = await attempt("decline");
    const status = (await getProposal()).status;
    assert.deepEqual(
      {
        publicWhilePending,
        short,
        funded,
        canConfirm: proposalView.canConfirm,
        canDecline: proposalView.canDecline,
        confirm,
        decline,
        status,
      },
      {
        publicWhilePending: true,
        short: ["30000", "10000", "20000"],
        funded: ["30000", "30000", "0"],
        canConfirm: false,
        canDecline: false,
        confirm: 403,
        decline: 403,
        status: "sent",
      },
    );
    console.log(
      "PASS FIN06 historical link cannot reject, retained gap and top-up, public terms during receipt denial",
    );
  } finally {
    await server?.close();
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);
