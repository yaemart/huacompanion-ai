import assert from "node:assert/strict";
import pg from "pg";
import { randomUUID } from "node:crypto";
import { quoteLocalTime } from "../../src/lib/quote-time";
import { financePreflight } from "../helpers/finance-preflight.mjs";
import { acceptanceBase, acceptanceServer } from "../helpers/customer-acceptance-server";
import { entryBrowserDriver } from "../helpers/inquiry-entry-browser-driver";
await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { financeTermsFixture } = await import("../helpers/finance-terms-fixture");
    const f = await financeTermsFixture(p, db);
    const { caseID, actor, boss, independent, x } = f;
    async function login(id: number | string, password = x.f.password) {
      const { email } = await p.findByID({ collection: "staff", id, depth: 0 });
      const { token } = await p.login({
        collection: "staff",
        data: { email, password },
      });
      assert.ok(token);
      return { authorization: "JWT " + token };
    }
    const operators = await login(actor.id);
    const manager = await login(independent.id);
    const admin = await login(boss.id);
    const read = async (id: number | string, headers: Record<string, string>, target = caseID) => {
      const r = await fetch(
        acceptanceBase +
          "/api/business?resource=frozen-quotes&id=" +
          target +
          "&expectedActorID=" +
          id,
        { headers },
      );
      assert.equal(r.status, 200);
      return (await r.json()).finance;
    };
    server = await acceptanceServer();
    await server.restart();
    const first = await read(actor.id, operators);
    assert.ok(first, "scoped quote needs a payment plan");
    assert.equal(first.version, 0);
    assert.equal(first.administration, undefined);
    assert.equal(first.supplement, undefined);
    assert.ok((await read(boss.id, admin)).supplement);
    assert.ok((await read(boss.id, admin)).administration);
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { sql } = await import("@payloadcms/db-postgres");
    const inquiry = await p.create({
      collection: "inquiries",
      req: { user: { ...f.admin, collection: "staff" } },
      data: {
        reference: randomUUID(),
        requestKey: randomUUID(),
        contentHash: randomUUID(),
        name: "Fictional case",
        email: "first@example.invalid",
        categories: ["business"],
        city: "Shanghai",
        status: "new",
        team: x.f.team.id,
        owner: Number(actor.id),
      },
    });
    const blank = await p.create({
      collection: "service-cases",
      data: { inquiry: inquiry.id, title: "First terms", stage: "quoting", revision: 1 },
    });
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_term_scopes(case_id) VALUES(${blank.id})`);
    });
    const fresh = await fetch(acceptanceBase + "/api/business?id=" + blank.id, { headers: admin });
    assert.equal(fresh.status, 200);
    const empty = await fresh.json();
    assert.equal(empty.quotes.length, 0);
    assert.equal(empty.features.paymentPlan, true);
    await entryBrowserDriver(async (b) => {
      await b.send("Network.setExtraHTTPHeaders", { headers: admin });
      await b.send("Page.navigate", { url: acceptanceBase + "/business-center?id=" + blank.id });
      await b.until(
        async () => (await b.evaluate("!!document.querySelector('[data-first-quote]')")) === true,
      );
      await b.click("起草首份报价与付款计划");
      await b.until(
        async () =>
          (await b.evaluate("!!document.querySelector('[aria-label=移除费用\\\\ 1]')")) === true,
      );
      await b.click("添加费用行");
      assert.equal(
        await b.evaluate("document.querySelectorAll('[aria-label^=移除费用]').length"),
        2,
      );
    });
    console.log("PASS FIN03 scoped empty case can start its first quotation");
    const url = acceptanceBase + "/business-center?id=" + caseID;
    const draft = await f.prepare(0, undefined, async (quote) => {
      const pre = await read(actor.id, operators);
      assert.equal(pre.review.approved, false);
      assert.equal(pre.review.canApprove, false);
      assert.equal(pre.review.quoteID, quote);
      assert.doesNotMatch(
        JSON.stringify(pre),
        /personID|rosterRef|contentDigest|payerRef|merchantAccount|evidence|privateCost/i,
      );
      assert.equal((await read(independent.id, manager)).review.canApprove, true);
      await entryBrowserDriver(async (b) => {
        const find = (s: string) => "document.querySelector(" + JSON.stringify(s) + ")";
        const wait = async (s: string) =>
          b.until(async () => (await b.evaluate("!!" + find(s))) === true);
        await b.send("Network.setExtraHTTPHeaders", { headers: manager });
        await b.send("Page.navigate", { url });
        await wait("[data-finance-approve]");
        assert.equal(
          await b.evaluate(
            "!!document.querySelector('[aria-label=发出报价] button:not(:disabled)')",
          ),
          false,
        );
        await b.evaluate(find("[data-finance-approve]") + ".click()");
        await wait("[data-payment-approved]");
        await b.evaluate("window.dispatchEvent(new Event('blur'))");
        await b.until(
          async () =>
            (await b.evaluate("!document.querySelector('[data-payment-approved]')")) === true,
        );
        // Hold a completed manager read until the replacement account has been checked.
        await b.evaluate(`window.originalRead=window.fetch;window.fetch=async(...args)=>{
          const res=await window.originalRead(...args);
          if(String(args[0]).includes("frozen-quotes")&&!window.oldRead){
            const copy=await res.clone().json();
            window.oldRead=true;
            return {...res,ok:true,status:200,json:()=>new Promise(done=>{window.finishOld=()=>done(copy)})};
          }return res;
        };window.dispatchEvent(new Event("focus"))`);
        await b.until(
          async () => (await b.evaluate("typeof window.finishOld==='function'")) === true,
        );
        await b.evaluate("window.dispatchEvent(new Event('blur'))");
        await b.send("Network.setExtraHTTPHeaders", { headers: operators });
        await b.evaluate("window.dispatchEvent(new Event('focus'))");
        await b.until(
          async () =>
            (await b.evaluate("document.body.innerText.includes('登录身份已失效')")) === true,
        );
        await b.evaluate(
          "finishOld();new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))",
        );
        assert.equal(
          await b.evaluate(
            "document.querySelectorAll('[data-payment-approved],[data-finance-approve]').length",
          ),
          0,
        );
      });
      const result = await db.query(
        "SELECT operation_key FROM finance_events WHERE action='approve-terms' AND staff_id=$1",
        [independent.id],
      );
      assert.equal(result.rowCount, 1);
      return result.rows[0].operation_key;
    });
    assert.equal((await read(actor.id, operators)).review.approved, true);
    await entryBrowserDriver(async (b) => {
      await b.send("Network.setExtraHTTPHeaders", { headers: admin });
      await b.send("Page.navigate", { url });
      await b.until(
        async () => (await b.evaluate("!!document.querySelector('.staff-funds details')")) === true,
      );
      await b.evaluate(`document.querySelector(".staff-funds details").open=true;
      const type=document.querySelector(".staff-funds details select");type.value="customer";type.dispatchEvent(new Event("change",{bubbles:true}))`);
      await b.until(
        async () =>
          (await b.evaluate(
            "!!document.querySelector('[name=capability] option[value=view-funds]')",
          )) === true,
      );
      await b.evaluate(`const f=document.querySelector('.staff-funds form');f.elements.target.value="${f.body.expectedCustomerID}";
      f.elements.from.value="${quoteLocalTime(x.f.at(-1))}";f.elements.to.value="${quoteLocalTime(x.f.at(1))}";f.requestSubmit()`);
      const granted = async () =>
        (await read(boss.id, admin)).administration.current.some(
          (g: { capability: string }) => g.capability === "view-funds",
        );
      await b.until(granted);
      await b.until(
        async () =>
          (await b.evaluate(
            "document.querySelector('.staff-funds details')?.textContent.includes('查看资金进度') && !document.querySelector('.staff-funds [role=status]')",
          )) === true,
      );
      await b.evaluate(`document.querySelector(".staff-funds details").open=true;
      const revoke=[...document.querySelectorAll(".staff-funds form")].find(form=>form.querySelector('[name=reason]')&&form.textContent.includes("查看资金进度"));
      revoke.elements.reason.value="结束测试授权";revoke.requestSubmit()`);
      await b.until(async () => !(await granted()));
    });
    console.log(
      "PASS FIN01 administrator grants and revokes one customer capability in the real desk",
    );
    await f.revoke();
    assert.equal((await read(actor.id, operators)).review.approved, false);
    await f.denied(() => draft.send(), 403);
    console.log(
      "PASS FIN01/03 employee scope, independent approval, no premature send, actor switch, revoked proof",
    );
    const old = await financeTermsFixture(p, db);
    const oldAdmin = await login(old.boss.id, old.x.f.password);
    await entryBrowserDriver(async (b) => {
      await b.send("Network.setExtraHTTPHeaders", { headers: oldAdmin });
      await b.send("Page.navigate", { url: acceptanceBase + "/business-center?id=" + old.caseID });
      await b.until(
        async () => (await b.evaluate("!!document.querySelector('[data-supplement]')")) === true,
      );
      await b.click("起草存量付款补签");
      await b.until(
        async () =>
          (await b.evaluate("document.querySelectorAll('.payment-editor').length===3")) === true,
      );
      await b.evaluate(`const section=document.querySelector('[aria-label=存量付款补签]');
      const set=(el,v)=>{Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el),"value").set.call(el,v);el.dispatchEvent(new Event("input",{bubbles:true}))};
      set(section.querySelector("input[type=datetime-local]"),"${quoteLocalTime(old.x.f.at(1))}");
      section.querySelectorAll("textarea").forEach(el=>set(el,"签认后按本项约定办理退改"))`);
      await b.click("提交补签审批");
      await b.until(
        async () =>
          (await b.evaluate(
            "document.querySelector('.staff-funds')?.textContent.includes('存量补签 · 第 1 版')",
          )) === true,
      );
    });
    assert.equal((await read(old.boss.id, oldAdmin, old.caseID)).review.canApprove, false);
    console.log(
      "PASS FIN03 historical supplement keeps original prices and requires independent approval",
    );
    const { amendmentFixture } = await import("../helpers/finance-amendment-fixture");
    const amendment = await amendmentFixture(p, db);
    const { f: affected } = amendment.a;
    const owner = await login(affected.actor.id, affected.x.f.password);
    const account = await read(affected.actor.id, owner, affected.caseID);
    assert.deepEqual(account.register, [0]);
    assert.ok(account.coverage.length);
    assert.doesNotMatch(
      JSON.stringify(account),
      /rosterRef|payerRef|merchantAccount|evidence|contentDigest/i,
    );

    const evidence = randomUUID();
    const digest = "a".repeat(64);
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,source,content_digest)
      VALUES(${evidence},${affected.caseID},'bank',${digest})`);
    });
    await entryBrowserDriver(async (b) => {
      await b.send("Network.setExtraHTTPHeaders", { headers: owner });
      await b.send("Page.navigate", {
        url: acceptanceBase + "/business-center?id=" + affected.caseID,
      });
      await b.until(
        async () =>
          (await b.evaluate("!!document.querySelector('.staff-funds input[name=amount]')")) ===
          true,
      );
      const values = {
        amount: "100",
        channel: "fixture-bank",
        account: "7",
        when: quoteLocalTime(affected.x.f.at(-1)),
        payer: randomUUID(),
        reference: randomUUID().replaceAll("-", ""),
        evidence,
        digest,
      };
      await b.evaluate(`const input=document.querySelector(".staff-funds input[name=amount]");
        input.closest("details").open=true;
        for(const [k,v] of Object.entries(${JSON.stringify(values)}))input.form.elements.namedItem(k).value=v;
        input.form.requestSubmit()`);
      await b.until(
        async () =>
          (await db.query("SELECT 1 FROM finance_payments WHERE evidence=$1", [evidence]))
            .rowCount === 1,
      );
      await b.until(
        async () =>
          (await b.evaluate(
            "!!document.querySelector('.staff-funds input[name=amount]') && !document.querySelector('.staff-funds input[name=amount]').value",
          )) === true,
      );
    });
    const pending = await read(affected.actor.id, owner, affected.caseID);
    assert.deepEqual(pending.coverage, account.coverage);
    assert.ok(!JSON.stringify(pending).includes(evidence));
    console.log(
      "PASS FIN01 registration is pending only, with no unverified coverage or returned evidence",
    );
    const proposal = await amendment.prepare();
    const changed = await read(affected.actor.id, owner, affected.caseID);
    assert.ok(changed.review.amendment);
    assert.ok(changed.review.pending > 0);
    assert.ok(changed.review.lines.some((l: { change: string }) => l.change === "retained"));
    assert.ok(changed.review.lines.some((l: { change: string }) => l.change === "new"));
    await proposal.approve();
    assert.equal((await read(affected.actor.id, owner, affected.caseID)).review.approved, true);
    console.log(
      "PASS FIN06 owner projection and amended plan distinguish retained, pending and new amounts",
    );
  } finally {
    await server?.close();
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);
