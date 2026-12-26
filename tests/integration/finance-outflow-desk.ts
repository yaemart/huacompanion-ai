import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
import {
  acceptancePost,
  acceptanceBase,
  acceptanceServer,
} from "../helpers/customer-acceptance-server";
import { entryBrowserDriver } from "../helpers/inquiry-entry-browser-driver";
await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-outflow-desk");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { attemptFixture } = await import("../helpers/finance-refund-attempts");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const f = await attemptFixture(p, db, "hundred");
    const batch = await f.prepareAttempt(3000, 0);
    const split = await attemptFixture(p, db, "single");
    await split.prepareAttempt(10000, 40000);
    const { outflowWork } = await import("../../src/server/finance/outflow-work");
    const reviewSplit = async () =>
      JSON.stringify(await outflowWork(p, split.approver.user, split.base.caseID));
    const both = await reviewSplit();
    assert.equal(both.match(/权益行 1 · 原款/g)?.length, 2);
    assert.doesNotMatch(both, /权益行 2/);
    assert.match(both, /approve-refund/);
    await split.withdraw();
    assert.doesNotMatch(await reviewSplit(), /approve-refund/);
    console.log("PASS two payments share one entitlement and withdrawn consent blocks approval");
    const { caseID, actor, boss, x } = f.a.f;
    async function login(id: number | string, password = x.f.password) {
      const { email } = await p.findByID({ collection: "staff", id, depth: 0 });
      const { token } = await p.login({ collection: "staff", data: { email, password } });
      assert.ok(token);
      return { authorization: "JWT " + token };
    }
    const owner = await login(actor.id);
    const admin = await login(boss.id);
    const finance = await login(f.executor);
    const manager = await login(f.reviewer);
    const url = (id: number) => acceptanceBase + "/finance-center?id=" + id;
    const queue = (id: number) =>
      acceptanceBase + "/api/business/finance/desk?caseID=" + id + "&view=outflows";
    const get = async (id: number, headers: Record<string, string>) =>
      fetch(queue(id), { headers });
    server = await acceptanceServer();
    await server.restart();
    const first = await get(caseID, manager);
    assert.equal(first.status, 200, "manager should see a scoped outflow queue");
    assert.match(first.headers.get("cache-control") ?? "", /no-store/);
    const preview = await first.text();
    assert.match(preview, /approve-refund/);
    assert.match(preview, /已完成.*剩余.*可退费用/);
    assert.match(preview, /权益行 1 · 原款/);
    assert.doesNotMatch(
      preview,
      /paymentKey|beneficiaryRef|proof|assessment|destinationRef|contentDigest|evidenceRef|personID|signature/i,
    );
    assert.ok(!preview.includes(batch.approval.entries[0].destinationRef));
    console.log("PASS authorized manager sees masked allocations only");
    assert.equal((await get(caseID, admin)).status, 404);
    await f.a.grant(Number(actor.id), "request-refund-for-case", 1);
    const root = "/api/business/finance";
    const stale = {
      protocol: "finance-work-v1",
      actorID: f.reviewer,
      caseID,
      action: "approve-refund",
      operationKey: randomUUID(),
      fields: {},
      token: JSON.parse(preview).rows[0].actions[0].token,
    };
    const old = await acceptancePost(root + "/desk", stale, manager);
    assert.equal(old.status, 200);
    const digest = (await old.json()).digest;
    assert.ok(digest);
    assert.notEqual((await acceptancePost(root, { ...stale, digest }, finance)).status, 200);
    const latestStart = async (id: number) => {
      const { signedOutflows } = await import("../../src/server/finance/outflow-history");
      return financeStorage(p, true, async (ctx) => {
        const c = (await signedOutflows(ctx, id)).findLast(
          (r) => r.cmd.action === "start-outflow",
        )?.cmd;
        assert.ok(c?.action === "start-outflow");
        return c;
      });
    };
    const archive = async (id: number) => {
      const { attemptKey, hold } = await latestStart(id);
      const reference = randomUUID();
      const settlement = {
        channel: "fixture-bank",
        merchantAccountID: 7,
        reference: randomUUID().replaceAll("-", ""),
        occurredAt: new Date().toISOString(),
        amountMinor: hold.amountMinor,
        currency: hold.currency,
        hold,
        attemptKey,
        payee: { kind: "company" },
        direction: "outbound",
        outcome: "settled",
      };
      const hash = createHash("sha256")
        .update(JSON.stringify([reference, settlement]))
        .digest("hex");
      await financeStorage(p, false, async ({ query }) => {
        await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,source,content_digest,settlement)
VALUES(${reference},${id},'bank',${hash},${JSON.stringify(settlement)}::jsonb)`);
      });
      return reference;
    };
    const count = async (id: number, action: string) =>
      Number(
        (
          await db.query("SELECT count(*) FROM finance_outflows WHERE case_id=$1 AND action=$2", [
            id,
            action,
          ])
        ).rows[0].count,
      );
    await entryBrowserDriver(async (b) => {
      const browser = b.evaluate;
      const selector = (a: string) => "document.querySelector('[data-work=" + a + "]')";
      const wait = async (a: string) =>
        b.until(async () => (await browser("!!" + selector(a))) === true);
      async function open(headers: Record<string, string>, id: number, staff = false) {
        await b.send("Network.setExtraHTTPHeaders", { headers });
        await b.send("Page.navigate", {
          url: staff ? acceptanceBase + "/business-center?id=" + id : url(id),
        });
      }
      async function enter(
        id: number,
        action: string,
        fields: Record<string, string> = {},
        drop = false,
      ) {
        await wait(action);
        const n = await count(id, action);
        if (drop)
          await browser(`const realFetch=window.fetch;
window.fetch=async(...args)=>{
const response=await realFetch(...args);
if(args[0]==="/api/business/finance"&&response.ok){
window.fetch=realFetch;
throw new TypeError("Simulated response loss");
}
return response;
}`);
        assert.equal(
          await browser(
            "(()=>{const form=" +
              selector(action) +
              ";for(const [k,v] of Object.entries(" +
              JSON.stringify(fields) +
              "))form.elements.namedItem(k).value=v;form.querySelector('button').focus();return form.checkValidity()})()",
          ),
          true,
        );
        for (const type of ["keyDown", "keyUp"])
          await b.send("Input.dispatchKeyEvent", {
            type,
            key: "Enter",
            code: "Enter",
            windowsVirtualKeyCode: 13,
            ...(type === "keyDown" ? { text: "\r" } : {}),
          });
        await b.until(async () => (await count(id, action)) === n + 1);
        if (drop) {
          const pending = () =>
            b.until(
              async () =>
                (await browser(
                  "document.querySelector('.outflow-desk')?.innerText.includes('查证原操作')",
                )) === true,
            );
          await pending();
          await b.send("Page.reload");
          await pending();
          assert.equal(await browser("document.querySelectorAll('.outflow-desk form').length"), 0);
          await b.click("查证原操作");
          await b.until(
            async () =>
              (await browser(
                "document.querySelector('.outflow-desk')?.innerText.includes('原尝试 · 执行中')",
              )) === true,
          );
          return;
        }
        await b.until(
          async () =>
            (await browser(
              "document.querySelector('.outflow-desk [role=status]')?.textContent.includes('已登记')",
            )) === true,
        );
      }
      await open(owner, caseID, true);
      await wait("request-refund-for-case");
      assert.equal(await browser("!!" + selector("approve-refund")), false);
      await browser(
        selector("request-refund-for-case") +
          ".elements.reason.value='sensitive';window.dispatchEvent(new Event('blur'))",
      );
      await b.until(
        async () => (await browser("!document.querySelector('.outflow-desk')")) === true,
      );
      await b.send("Network.setExtraHTTPHeaders", { headers: admin });
      await browser("window.dispatchEvent(new Event('focus'))");
      await b.until(async () => (await browser("document.readyState==='complete'")) === true);
      assert.equal(await browser("!!" + selector("request-refund-for-case")), false);
      await open(admin, caseID);
      await b.until(
        async () => (await browser("document.body.innerText.includes('财务工作台')")) === true,
      );
      assert.equal(await browser("!!" + selector("approve-refund")), false);
      console.log("PASS owner, blur, changed identity and ungranted administrator");
      const oldCount = await count(caseID, "approve-refund");
      await open(manager, caseID);
      await enter(caseID, "approve-refund");
      assert.equal((await acceptancePost(root, { ...stale, digest }, manager)).status, 409);
      assert.equal(await count(caseID, "approve-refund"), oldCount + 1);
      await open(finance, caseID);
      await enter(caseID, "start-outflow", {}, true);
      await wait("mark-outflow-unknown");
      await browser(`window.recover=window.fetch;
window.fetch=async(...args)=>{
const res=await window.recover(...args);
if(!String(args[0]).includes("view=attempt"))return res;
window.fetch=window.recover;
return Response.json({...await res.json(),status:"reversed"});
};`);
      await b.click("查证原尝试");
      await b.until(
        async () =>
          (await browser(
            "document.querySelector('.outflow-desk')?.innerText.includes('已冲正')",
          )) === true,
      );
      await enter(caseID, "mark-outflow-unknown", { reason: "Awaiting bank confirmation" });
      await b.until(
        async () =>
          (await browser(
            "document.querySelector('.outflow-desk')?.innerText.includes('查证原尝试')",
          )) === true,
      );
      assert.equal(await browser("document.querySelectorAll('.outflow-desk form').length"), 0);
      await b.click("查证原尝试");
      await enter(caseID, "record-outflow", { reference: await archive(caseID) });
      assert.doesNotMatch(await (await get(caseID, finance)).text(), /verify-outflow/);
      await open(manager, caseID);
      await enter(caseID, "verify-outflow");
      assert.equal(await count(caseID, "start-outflow"), 1);
      assert.equal((await f.state()).installments[0].R, 3000n);
      console.log(
        "PASS keyboard approval, old page rejected, original attempt recovered, separated verification",
      );
      await open(owner, caseID, true);
      await enter(caseID, "request-refund-for-case", {
        reason: "Service change",
        amount: "100",
        destination: randomUUID(),
      });
      console.log(
        "PASS lost browser response, reload, original receipt and attempt only; owner application",
      );
      const { partnerFixture } = await import("../helpers/finance-commission");
      const { settlementFixture } = await import("../helpers/finance-settlement");
      const order = await attemptFixture(p, db, "commission");
      const partner = await partnerFixture(p, order);
      const signed = partner.request(null, 0, 1000, undefined, undefined, order.a.f.x.f.at(-1));
      const posted = await partner.propose(signed);
      await partner.approve(partner.review(signed, posted.objectID));
      const active = await partner.status();
      assert.equal(active.status, "known");
      const account = {
        id: active.accounts[0].payableID,
        objectID: posted.objectID,
        fields: signed,
      };
      const desk = await settlementFixture(p, db, order.a, order.base);
      const settlement = await desk.prepare(account, 3000);
      const issuer = await login(desk.actorID, order.a.f.x.f.password);
      const checker = await login(settlement.approval.expectedActorID, order.a.f.x.f.password);
      const id = order.base.caseID;
      await b.send("Emulation.setDeviceMetricsOverride", {
        width: 375,
        height: 760,
        deviceScaleFactor: 1,
        mobile: true,
      });
      await open(checker, id);
      await enter(id, "approve-settlement");
      await open(issuer, id);
      await enter(id, "start-outflow");
      await enter(id, "record-outflow", { reference: await archive(id) });
      await open(checker, id);
      await enter(id, "verify-outflow");
      assert.equal((await desk.read(account.id)).settled, 3000n);
      await open(issuer, id);
      await enter(id, "dispute-payable", { from: "3000", to: "3500", reason: "Partial review" });
      await wait("propose-settlement");
      assert.equal((await desk.read(account.id)).disputed, 500n);
      assert.equal(
        await browser(
          "Array.from(document.querySelectorAll('.outflow-desk article')).every(e=>e.scrollWidth<=e.clientWidth&&e.getBoundingClientRect().right<=innerWidth)",
        ),
        true,
      );
      const until = await browser(
        "new Date(Date.now()+3600000-new Date().getTimezoneOffset()*60000).toISOString().slice(0,16)",
      );
      await enter(id, "propose-settlement", {
        amount: "500",
        destination: randomUUID(),
        expiresAt: String(until),
      });
      const submitted = await count(id, "propose-settlement");
      assert.equal(submitted, 2);
      await enter(id, "dispute-payable", { from: "3500", to: "4000", reason: "Block proposal" });
      assert.doesNotMatch(await (await get(id, checker)).text(), /approve-settlement/);
      const paused = await desk.prepare(account, 500);
      await paused.approve();
      await open(issuer, id);
      await wait("start-outflow");
      await enter(id, "dispute-payable", { from: "4000", to: "4500", reason: "Pause hold" });
      const blocked = await (await get(id, issuer)).text();
      assert.match(blocked, /cancel-outflow/);
      assert.doesNotMatch(blocked, /start-outflow/);
      assert.match(blocked, /"净应付":"8000"/);
      assert.match(blocked, /"争议冻结":"1000"/);
      assert.match(blocked, /4000, 4500/);
      console.log("PASS stale settlement hidden and overlapping dispute preserves hold");
      console.log("PASS narrow screen partial settlement, evidence and scoped partial dispute");
      const { supplierJourney } = await import("../helpers/finance-journey");
      const { supplierFixture } = await import("../helpers/finance-supplier-payable");
      const journey = await supplierJourney(p, db);
      const supplier = await supplierFixture(p, db, journey);
      const a = await supplier.item(),
        second = await supplier.item(true);
      const part = a.record(),
        next = second.record();
      await supplier.send(part);
      await supplier.send(next);
      const request = supplier.proposal({});
      const proposer = await login(request.expectedActorID, journey.x.a.f.x.f.password);
      const supply = await (await get(supplier.base.caseID, proposer)).text();
      assert.equal(supply.match(/propose-payable/g)?.length, 2);
      assert.ok(
        !supply.includes(part.proof.executor) && !supply.includes(next.proof.acceptanceRef),
      );
      await open(proposer, supplier.base.caseID);
      await enter(supplier.base.caseID, "propose-payable");
      await wait("propose-payable");
      await enter(supplier.base.caseID, "propose-payable");
      console.log("PASS separate signed supplier segments and matching payable requests");
    });
  } finally {
    await server?.close();
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);
