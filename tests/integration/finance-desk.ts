import assert from "node:assert/strict";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";
import {
  acceptanceBase,
  acceptanceServer,
  acceptancePost,
} from "../helpers/customer-acceptance-server";
import { entryBrowserDriver } from "../helpers/inquiry-entry-browser-driver";
await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
    const a = await allocationFixture(p, db);
    const { f } = a;
    const { caseID, admin, x } = f;
    const password = x.f.password;
    const employee = await p.create({
      collection: "staff",
      user: admin,
      data: {
        role: "finance",
        email: "desk@example.invalid",
        name: "Fictional finance",
        team: x.f.team.id,
        password,
        active: true,
      },
    });
    const { randomUUID } = await import("node:crypto");
    await f.enroll(employee.id, randomUUID());
    await a.grant(employee.id, "verify-payment", 0);
    await a.grant(employee.id, "read-evidence", 1);
    const revoke = await a.grant(employee.id, "allocate", 2);
    const cmd = { ...(await a.register(200)), expectedActorID: employee.id };
    server = await acceptanceServer();
    await server.restart();
    const path = "/api/business/finance";
    const desk = path + "/desk?caseID=" + caseID;
    const url = acceptanceBase + "/finance-center?id=" + caseID;
    assert.equal((await fetch(url)).status, 200, "finance login page");
    const login = await acceptancePost("/api/staff/login", { email: employee.email, password }, {});
    assert.equal(login.status, 200);
    const cookie = login.headers.get("set-cookie")!.split(";")[0];
    const headers = { cookie, origin: acceptanceBase };
    const get = async (suffix: string, auth: Record<string, string> = headers) =>
      fetch(acceptanceBase + suffix, { headers: auth });
    assert.equal((await get(desk, {})).status, 401);
    assert.equal((await get("/api/business?id=" + caseID)).status, 403);
    const first = await get(desk);
    assert.equal(first.status, 200);
    assert.match(first.headers.get("cache-control") ?? "", /no-store/);
    const view = await first.json();
    assert.equal(view.pending[0].objectID, cmd.objectID);
    assert.doesNotMatch(
      JSON.stringify(view),
      /payerRef|contentDigest|reference|personID|rosterRef|operationKey/i,
    );
    const proof = await get(path + "?caseID=" + caseID, {
      ...headers,
      "X-Finance-Evidence-Payment": String(cmd.objectID),
    });
    assert.equal(proof.status, 200);
    assert.ok((await proof.json()).evidence.reference);
    assert.equal(
      (
        await db.query("SELECT count(*) n FROM finance_evidence_reads WHERE payment_id=$1", [
          cmd.objectID,
        ])
      ).rows[0].n,
      "1",
    );
    await entryBrowserDriver(async (b) => {
      const wait = async (s: string) => {
        console.log("Checking desk", s);
        await b.until(async () => {
          try {
            return (
              (await b.evaluate("!!document.querySelector(" + JSON.stringify(s) + ")")) === true
            );
          } catch (e) {
            if (
              e instanceof Error &&
              /navigated|context was destroyed|Cannot find context/.test(e.message)
            )
              return false;
            throw e;
          }
        });
      };
      await b.send("Page.navigate", { url });
      await wait("[data-native-login] [name=email]");
      await b.evaluate(`const form=document.querySelector('[name=email]').form;form.elements.email.value=${JSON.stringify(employee.email)};
 form.elements.password.value=${JSON.stringify(password)};form.requestSubmit()`);
      await wait("[data-verify]");
      await b.evaluate(`const original=window.fetch;window.fetch=async(...args)=>{
 const res=await original(...args);
 if(args[0]==="${path}"&&args[1]?.method==="POST"&&res.ok){window.fetch=original;throw Error("lost response")}
 return res};
 const verify=document.querySelector("[data-verify]");verify.elements.reference.value="${cmd.evidence.reference}";
 verify.elements.contentDigest.value="${cmd.evidence.contentDigest}";verify.requestSubmit()`);
      await wait("[data-recover]");
      const stored = String(await b.evaluate("JSON.stringify([localStorage,sessionStorage])"));
      assert.ok(
        !stored.includes(cmd.evidence.reference) && !stored.includes(cmd.evidence.contentDigest),
      );
      assert.doesNotMatch(stored, /payerRef|contentDigest|reference|verify-payment/);
      await b.evaluate("document.querySelector('[data-recover]').removeAttribute('data-recover')");
      await b.send("Page.reload");
      await wait("[data-recover]");
      await b.click("查询原操作回执");
      await wait("[data-allocate]");
      assert.equal(await b.evaluate("document.querySelector('[data-allocate] input').max"), "100");
      const race = await acceptancePost(path, { ...cmd, operationKey: randomUUID() }, headers);
      assert.equal(race.status, 409);
      await b.evaluate(`const real=window.fetch;window.fetch=async(...args)=>{
       const res=await real(...args);
       if(args[0]==="${path}"&&args[1]?.method==="POST"){
        window.fetch=real;
        window.rejectedStatus=res.status;
        await new Promise(done=>{window.releaseRejection=done});
       }
       return res;
      };
      const tooMuch=document.querySelector("[data-allocate]");
      tooMuch.elements.amount.max="200";
      tooMuch.elements.amount.value="101";
      tooMuch.requestSubmit()`);
      await b.until(
        async () => (await b.evaluate("typeof window.releaseRejection==='function'")) === true,
      );
      assert.equal(await b.evaluate("window.rejectedStatus"), 409);
      await b.evaluate("window.dispatchEvent(new Event('blur'))");
      await b.until(
        async () => (await b.evaluate("!document.querySelector('[data-allocate]')")) === true,
      );
      await b.evaluate("window.dispatchEvent(new Event('focus'))");
      await wait("[data-recover]");
      await b.evaluate("window.releaseRejection()");
      await wait("[data-allocate] input:enabled");
      assert.equal(
        await b.evaluate("Object.keys(sessionStorage).some(k=>k.startsWith('hua.finance.desk.'))"),
        false,
      );
      console.log(
        "PASS FIN08 late definitive rejection clears only the rejected operation after refocus",
      );
      await b.evaluate(
        `const alloc=document.querySelector("[data-allocate]");alloc.elements.amount.value="60";alloc.requestSubmit()`,
      );
      await b.until(
        async () =>
          (
            await db.query(
              "SELECT count(*) n FROM finance_allocation_batches WHERE payment_id=$1",
              [cmd.objectID],
            )
          ).rows[0].n === "1",
      );
      const otherTab = await b.openPeer!();
      await otherTab.send("Page.navigate", { url });
      await otherTab.until(
        async () =>
          (await otherTab.evaluate(
            "document.readyState==='complete'&&location.pathname==='/finance-center'",
          )) === true,
      );
      const competing = { ...(await a.register(300)), expectedActorID: employee.id };
      const postOnce =
        () => `fetch("${path}",{method:"POST",headers:{"content-type":"application/json"},
       body:JSON.stringify(${JSON.stringify({ ...competing, operationKey: randomUUID() })})}).then(r=>r.status)`;
      const responses = await Promise.all([b.evaluate(postOnce()), otherTab.evaluate(postOnce())]);
      assert.equal(responses.filter((v) => v === 200).length, 1);
      assert.equal(
        (
          await db.query("SELECT count(*) n FROM finance_payment_roots WHERE payment_id=$1", [
            competing.objectID,
          ])
        ).rows[0].n,
        "1",
      );
      console.log("PASS FIN08 two browser tabs only verify once");
    });
    const roots = await db.query(
      "SELECT count(*) n,sum(amount_minor) amount FROM finance_payment_roots WHERE payment_id=$1",
      [cmd.objectID],
    );
    assert.equal(roots.rows[0].n, "1");
    assert.equal(roots.rows[0].amount, "200");
    console.log(
      "PASS FIN01/02/08 native finance login, lost success, no body storage, no duplicate cash",
    );
    await server.restart();
    const after = await (await get(desk)).json();
    assert.equal(after.payments[0].unallocatedMinor, "140");
    await revoke();
    assert.equal((await (await get(desk)).json()).payments[0].canAllocate, false);
    console.log("PASS FIN09 allocation survives restart and revocation removes permission");
    const { correctionFixture } = await import("../helpers/finance-corrections-fixture");
    const { sql } = await import("@payloadcms/db-postgres");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const token = async (id: number | string, pw: string) => {
      const { email } = await p.findByID({ collection: "staff", id, depth: 0 });
      const auth = await p.login({ collection: "staff", data: { email, password: pw } });
      return { authorization: "JWT " + auth.token };
    };
    const other = await allocationFixture(p, db, false, x.f.team);
    const changes = correctionFixture(p, db, a, other);
    for (const item of [a, other]) {
      await changes.grant(changes.applicant, item, "request-correction");
      await changes.grant(changes.reviewer, item, "review-correction");
    }
    const submitter = await token(changes.applicant.id, password);
    const approver = await token(changes.reviewer.id, other.f.x.f.password);
    const queue = async (auth: Record<string, string>, id = caseID) => {
      const res = await get(path + "/desk?caseID=" + id, auth);
      assert.equal(res.status, 200);
      return res.json();
    };
    const send = async (input: unknown, auth: Record<string, string>, route = path) => {
      const res = await acceptancePost(route, input, auth);
      assert.equal(res.status, 200, route);
      return res.json();
    };
    const freeze = await changes.request(
      a,
      { objectID: cmd.objectID, revision: after.payments[0].expectedRevision },
      other,
    );
    await send(freeze, submitter);
    const frozen = (await queue(submitter)).installments[0];
    const frozenAmounts = [frozen.gapMinor, frozen.topUpMinor];
    await entryBrowserDriver(async (b) => {
      await b.send("Network.setExtraHTTPHeaders", { headers: submitter });
      await b.send("Page.navigate", { url });
      await b.until(
        async () =>
          (await b.evaluate("!!document.querySelector('[data-allocate] input')")) === true,
      );
      assert.equal(await b.evaluate("document.querySelector('[data-allocate] input').max"), "40");
    });
    await send(changes.decision(freeze, "reject"), approver);
    for (const action of [20, other]) {
      const cash = await a.pay(110);
      const correction = await changes.request(a, cash, action);
      const pre = await send(
        { ...correction, impactDigest: "0".repeat(64) },
        submitter,
        path + "/desk",
      );
      assert.deepEqual(pre, { impactDigest: correction.impactDigest });
      await send(correction, submitter);
      const find = (q: typeof view) =>
        q.payments.find((row: { objectID: number }) => row.objectID === cash.objectID);
      assert.equal(find(await queue(submitter)).review, undefined);
      const review = find(await queue(approver)).review;
      assert.ok(review?.canApprove);
      assert.doesNotMatch(JSON.stringify(review), /reference|contentDigest|operationKey/i);
      await send({ ...changes.decision(correction), ...review.target }, approver);
      const updated = find(
        await queue(submitter, typeof action === "number" ? caseID : other.f.caseID),
      );
      assert.equal(updated.principalMinor, typeof action === "number" ? "90" : "110");
    }
    console.log("PASS FIN10 impact preparation, independent reversal and cross-case reassignment");
    await changes.grant(changes.applicant, a, "reconcile");
    const bank = await a.pay(200, "2025-01-01T16:15:00.000Z");
    const ref = (
      await db.query("SELECT command->>'reference' AS ref FROM finance_payments WHERE id=$1", [
        bank.objectID,
      ])
    ).rows[0].ref;
    const entries = [
      {
        direction: "outbound",
        reference: ref,
        amountMinor: 199,
        occurredAt: "2025-01-02T00:15:00+08:00",
        status: "settled",
      },
      {
        reference: ref,
        amountMinor: 199,
        occurredAt: "2025-01-02T00:15:00+08:00",
        status: "settled",
      },
    ];
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_statements(case_id,provider,channel,account,currency,business_day,entries)
      VALUES(${caseID},0,'fixture-bank',7,'CNY','2025-01-02',${JSON.stringify(entries)}::jsonb)`);
    });
    await entryBrowserDriver(async (b) => {
      await b.send("Network.setExtraHTTPHeaders", { headers: submitter });
      await b.send("Page.navigate", { url });
      await b.until(
        async () => (await b.evaluate("!!document.querySelector('#desk-4 form')")) === true,
      );
      await b.evaluate(
        `const day=document.querySelector("#desk-4 form");day.elements.account.value="7";day.elements.date.value="2025-01-02";day.requestSubmit()`,
      );
      await b.until(
        async () => (await b.evaluate("document.body.innerText.includes('记录不符')")) === true,
      );
      assert.equal(
        await b.evaluate(
          "document.querySelector('#desk-4 article').innerText.includes('出款渠道记录')",
        ),
        true,
      );
      await b.click("确认本版日结并记录差异");
      await b.until(
        async () =>
          (await db.query("SELECT count(*) n FROM finance_reconciliations")).rows[0].n === "1",
      );
    });
    const report = await get(
      path +
        "?caseID=" +
        caseID +
        "&channel=fixture-bank&merchantAccountID=7&payee=company&currency=CNY&businessDate=2025-01-02",
      submitter,
    );
    const day = (await report.json()).day;
    assert.equal(day.previous.revision, 1);
    assert.ok(day.rows.some((r: { issues: string[] }) => r.issues.includes("mismatch")));
    console.log("PASS FIN14 reviewed mismatch still recorded after close");
    const { amendmentFixture } = await import("../helpers/finance-amendment-fixture");
    const amended = await amendmentFixture(p, db);
    const af = amended.a.f;
    const offer = await amended.prepare();
    await offer.approve();
    await offer.send();
    await offer.confirm(await offer.command());
    const { source, installments } = await amended.balances();
    const target = installments[1];
    const { financeCommand, customerFundsCommand } =
      await import("../../src/server/finance/commands");
    const payerCustomerID = af.body.expectedCustomerID;
    const base = {
      protocol: "finance-v1",
      caseID: af.caseID,
      expectedCaseRevision: await af.revision(),
    };
    for (const [grantRevision, capability] of ["view-funds", "authorize-transfer"].entries()) {
      await financeCommand(p, af.boss, {
        ...base,
        action: "grant-customer",
        expectedActorID: af.boss.id,
        operationKey: randomUUID(),
        targetCustomerID: payerCustomerID,
        grantRevision,
        capability,
        startsAt: af.x.f.at(-1),
        expiresAt: af.x.f.at(3),
      });
    }
    await correctionFixture(p, db, amended.a, amended.a).grant(
      af.independent,
      amended.a,
      "transfer",
    );
    const paymentKey = randomUUID();
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_payer_proofs(payment_key,root_id,payment_id,payer_ref,evidence_event,customer_id)
       SELECT ${paymentKey},r.id,r.payment_id,(p.command->>'payerRef')::uuid,v.event_id,${payerCustomerID}
       FROM finance_payment_roots r JOIN finance_payments p ON p.id=r.payment_id
       JOIN finance_payment_reviews v ON v.payment_id=p.id AND v.verified WHERE r.payment_id=${amended.payment.objectID}`);
    });
    const {
      lineId,
      sourceVersion,
      lineRevision,
      installmentID,
      installmentRevision,
      purpose,
      payee,
      beneficiary,
      currency,
    } = target;
    const consent = {
      ...base,
      action: "authorize-transfer",
      expectedCustomerID: payerCustomerID,
      operationKey: randomUUID(),
      objectID: null,
      expectedRevision: 0,
      agree: true,
      payerCustomerID,
      termsVersion: source.version,
      termsDigest: source.digest,
      effectiveFingerprint: source.plan.effectiveFingerprint,
      expiresAt: af.x.f.at(1),
      entries: [
        {
          paymentKey,
          allocationKey: amended.original.entries[0].sourceDetailID,
          allocationRevision: 3,
          balanceRevision: 3,
          lineId,
          sourceVersion,
          lineRevision,
          installmentID,
          installmentRevision,
          purpose,
          payee,
          beneficiary,
          currency,
          amountMinor: 100,
        },
      ],
    };
    await customerFundsCommand(p, af.principal, consent);
    await customerFundsCommand(p, af.principal, { ...consent, operationKey: randomUUID() });
    const officer = await token(af.independent.id, af.x.f.password);
    const choices = (await queue(officer, af.caseID)).moves;
    assert.equal(choices.length, 2);
    const move = choices[0];
    assert.ok(move);
    await send(
      {
        ...base,
        ...move,
        expectedActorID: af.independent.id,
        operationKey: randomUUID(),
        action: "transfer",
      },
      officer,
    );
    assert.deepEqual(
      { remaining: (await queue(officer, af.caseID)).moves.length, frozenAmounts },
      { remaining: 0, frozenAmounts: ["100", "40"] },
    );
    assert.equal((await amended.balances()).installments[1].assigned, 100n);
    console.log("PASS FIN12 exact open customer consent transfers once");
  } finally {
    await server?.close();
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);
