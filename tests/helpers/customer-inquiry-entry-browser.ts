import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { databaseFingerprints } from "./database-fingerprints";
import { businessCustomer, businessGrant } from "./customer-business-fixture";
import { entryBodyText, entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { beginAccessDraft } from "../../src/components/customer/access-draft";
import { accessRecoveryKey } from "../../src/components/customer/access-recovery";
export async function inquiryEntryBrowser(
  p: Payload,
  admin: Staff,
  operator: Staff,
  base: string,
  headers: {
    admin: Record<string, string>;
    op: Record<string, string>;
    editor: Record<string, string>;
  },
  inquiry: { id: number; reference: string },
) {
  const native = await businessCustomer(p),
    legacy = await businessCustomer(p, false);
  const revokeCustomer = await businessCustomer(p);
  const revokeSource = await businessGrant(
    p,
    admin,
    revokeCustomer.account.id,
    "inquiry",
    inquiry.id,
  );
  const teamID = Number(typeof operator.team === "object" ? operator.team?.id : operator.team);
  const crm = await (
    await import("./customer-crm-grant-basis")
  ).crmGrantLink(p, admin, inquiry.id, teamID);
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const path = base + "/business-center?inquiryID=" + inquiry.id;
  await entryBrowserDriver(async ({ send, evaluate, until, click }) => {
    const key = JSON.stringify(accessRecoveryKey),
      text = () => entryBodyText(evaluate);
    await (
      await import("./inquiry-entry-body-readiness.ts")
    ).inquiryEntryBodyReadiness({ send, evaluate, until, click });
    const record = async () => JSON.parse(String(await evaluate(`sessionStorage.getItem(${key})`)));
    const stamp = await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(()=>{
      const native=fetch.bind(window);window.__entryPosts=[];window.__entryStatuses=[];window.__entryEpoch=Math.random();
      window.fetch=async(...args)=>{const u=String(args[0]),i=args[1]||{};
        const b=i.body?JSON.parse(i.body):{};
        if(i.method==='POST'&&b.action!=='resolve-account'){
          window.__entryPosts.push(i.body);
          if(window.__entryMode==='loss')throw Error('MOCK response loss');
          if(window.__entryMode==='conflict')return new Response('{}',{status:409});
          if(window.__entryMode==='success')return new Response(JSON.stringify({customerID:b.customerID,target:b.target,
            revisions:{view:b.expected.view+1,confirm:0},changedCount:1,replayed:false}),{status:200});
        }
        const r=await native(...args);window.__entryStatuses.push({url:u,status:r.status});
        if(window.__holdLookup&&b.action==='resolve-account')return new Promise(resolve=>{window.__releaseLookup=()=>resolve(r);});
        if(window.__holdContext&&u.includes('resource=inquiry-context'))return new Promise(resolve=>{window.__releaseContext=()=>resolve(r);});
        return r;
      };})()`,
    });
    async function open(h = headers.admin) {
      await send("Network.setExtraHTTPHeaders", { headers: h });
      await send("Page.navigate", { url: path });
      await until(async () => (await entryBodyText(evaluate, true)).includes(inquiry.reference));
    }
    async function input(selector: string, value: string) {
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
      await send("Input.insertText", { text: value });
    }
    async function verify(email: string, marker: string) {
      await until(
        async () => (await evaluate("!!document.querySelector('input[type=email]')")) === true,
      );
      await input("input[type=email]", email);
      await click("核验客户");
      await until(async () => (await text()).includes(marker));
    }
    async function scenario(name: string, run: () => Promise<void>) {
      await open();
      await evaluate(`sessionStorage.removeItem(${key})`);
      await open();
      const before = await databaseFingerprints(pool);
      try {
        await run();
      } catch (e) {
        mkdirSync(".local/d3a2h", { recursive: true });
        writeFileSync(
          ".local/d3a2h/browser-failure.json",
          JSON.stringify(
            {
              name,
              url: await evaluate("location.href"),
              text: await text(),
              statuses: await evaluate("window.__entryStatuses"),
              record: await record(),
            },
            null,
            2,
          ),
        );
        console.error("FAIL D3a2h browser " + name);
        throw e;
      }
      assert.deepEqual(await databaseFingerprints(pool), before);
      console.log("PASS D3a2h browser " + name);
    }
    async function submit(mode = "native") {
      await verify(native.account.email, "当前页无授权来源");
      await evaluate(
        `window.__entryMode=${JSON.stringify(mode)};const s=document.querySelector('[aria-label=本次授予能力]');s.value='view';s.dispatchEvent(new Event('change',{bubbles:true}));`,
      );
      await input('[aria-label="独立授权原因"]', "Fictional independent inquiry reason");
      await input('[aria-label="授权核验摘要"]', "Fictional verified inquiry evidence");
      await evaluate("document.querySelector('input[name=independent]').click()");
      await until(
        async () =>
          (await evaluate(
            "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='提交独立授权'&&!b.disabled)",
          )) === true,
      );
      await click("提交独立授权");
    }
    await (
      await import("./customer-inquiry-entry-review")
    ).inquiryEntryReview(
      { send, evaluate, until, click },
      {
        p,
        admin,
        operator,
        base,
        headers: headers.op,
        inquiry,
        customerID: native.account.id,
        email: native.account.email,
      },
    );
    await scenario(
      "no service case, minimal context, legacy read-only, mobile and keyboard",
      async () => {
        assert.doesNotMatch(
          await text(),
          /PRIVATE entry subject|PRIVATE CRM CLIENT NAME|创建服务单|更新阶段|旧咨询关联管理/,
        );
        await verify(legacy.account.email, "旧账户仅可查看转换预检");
        assert.doesNotMatch(await text(), /确认核验并关联|撤销关联/);
        assert.equal(
          await evaluate(
            "[...document.querySelectorAll('button')].find(b=>b.textContent.includes('应用转换')).disabled",
          ),
          true,
        );
        await click("更换客户");
        await verify(native.account.email, "当前页无授权来源");
        for (const label of ["本次授予能力", "本次CRM能力"]) {
          assert.equal(
            await evaluate(
              `document.querySelector('[aria-label=${JSON.stringify(label)}]').textContent.includes('报价确认')`,
            ),
            false,
          );
        }
        mkdirSync(".local/d3a2h", { recursive: true });
        for (const width of [1440, 390]) {
          await send("Emulation.setDeviceMetricsOverride", {
            width,
            height: 1000,
            deviceScaleFactor: 1,
            mobile: width === 390,
          });
          assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
          const png = await send("Page.captureScreenshot", { format: "png" });
          writeFileSync(`.local/d3a2h/${width}.png`, Buffer.from(png.data!, "base64"));
        }
        await evaluate(
          "[...document.querySelectorAll('button')].find(b=>b.textContent==='更换客户').focus()",
        );
        await send("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "Enter",
          code: "Enter",
          text: "\r",
          windowsVirtualKeyCode: 13,
        });
        await send("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
        });
        await until(
          async () => (await evaluate("document.querySelector('input[type=email]')?.value")) === "",
        );
      },
    );
    const select = async (label: string, value: string) => {
      await evaluate(
        `(()=>{const s=document.querySelector('[aria-label=${JSON.stringify(label)}]');s.value=${JSON.stringify(value)};s.dispatchEvent(new Event('change',{bubbles:true}));})()`,
      );
    };
    await scenario("CRM source503 is exact inquiry and source revision", async () => {
      await verify(native.account.email, "当前页无授权来源");
      await select("CRM来源", crm.link.id + ":" + crm.link.revision);
      await select("本次CRM能力", "view");
      await input('[aria-label="CRM授权原因"]', "Fictional inquiry CRM reason");
      await input('[aria-label="CRM核验摘要"]', "Fictional inquiry CRM evidence");
      await evaluate("document.querySelector('input[name=crmAcknowledged]').click()");
      await click("提交CRM授权");
      await until(async () => (await record())?.state === "unknown");
      const body = JSON.parse((await record()).body);
      assert.deepEqual(body.target, { kind: "inquiry", id: inquiry.id });
      assert.equal(body.capability, "view");
      assert.deepEqual(body.origin, {
        kind: "crm-link",
        linkID: crm.link.id,
        linkRevision: crm.link.revision,
      });
      await until(
        async () =>
          (await evaluate(
            "window.__entryStatuses.some(x=>x.url==='/api/customer/access'&&x.status===503)",
          )) === true,
      );
    });
    await scenario("single inquiry source revoke503 cannot confirm or affect a case", async () => {
      await verify(revokeCustomer.account.email, "共 1 条来源");
      await select("撤销方式", "revoke-source");
      await select("撤销能力", "view");
      await select("撤销来源", String(revokeSource.source.id));
      await input('[aria-label="撤销原因"]', "Fictional inquiry source revoke reason");
      await evaluate("document.querySelector('input[name=revokeAcknowledged]').click()");
      await click("提交撤销");
      await until(async () => (await record())?.state === "unknown");
      const body = JSON.parse((await record()).body);
      assert.deepEqual(body.target, { kind: "inquiry", id: inquiry.id });
      assert.equal(body.capability, "view");
      assert.equal(body.action, "revoke-source");
      assert.equal(body.sourceID, revokeSource.source.id);
      await until(
        async () =>
          (await evaluate(
            "window.__entryStatuses.some(x=>x.url==='/api/customer/access'&&x.status===503)",
          )) === true,
      );
    });
    await scenario("actual503 original body key retry and current URL reload", async () => {
      await submit();
      await until(async () => (await record())?.state === "unknown");
      const original = await record();
      assert.equal(JSON.parse(original.body).target.kind, "inquiry");
      assert.equal(JSON.parse(original.body).target.id, inquiry.id);
      assert.equal(JSON.parse(original.body).capability, "view");
      await click("按原请求重试");
      await until(async () => Number(await evaluate("window.__entryPosts.length")) === 2);
      assert.deepEqual(await evaluate("window.__entryPosts"), [original.body, original.body]);
      await until(
        async () =>
          (await evaluate(
            "window.__entryStatuses.filter(x=>x.url==='/api/customer/access'&&x.status===503).length",
          )) === 2,
      );
      const epoch = await evaluate("window.__entryEpoch");
      await send("Page.reload");
      await until(
        async () =>
          (await evaluate("window.__entryEpoch")) !== epoch &&
          (await evaluate("!!document.querySelector('[aria-label=原授权请求]')")) === true,
      );
      assert.equal((await record()).body, original.body);
      assert.equal((await record()).operationKey, original.operationKey);
      await click("按原请求重试");
      await until(async () => Number(await evaluate("window.__entryPosts.length")) === 1);
      assert.deepEqual(await evaluate("window.__entryPosts"), [original.body]);
      await until(
        async () =>
          (await evaluate(
            "window.__entryStatuses.some(x=>x.url==='/api/customer/access'&&x.status===503)",
          )) === true,
      );
      await until(
        async () =>
          (await evaluate(
            "document.querySelector('a[aria-disabled]')?.getAttribute('aria-disabled')",
          )) === "false",
      );
      await click("返回原授权目标恢复");
      await until(
        async () =>
          (await evaluate("location.search")) === "?access=inquiry&recoverInquiry=" + inquiry.id,
      );
      assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
    });
    await scenario("storage failure prevents any new POST", async () => {
      await verify(native.account.email, "当前页无授权来源");
      await evaluate("Storage.prototype.setItem=function(){throw Error('MOCK storage failure')}");
      await evaluate(
        "const s=document.querySelector('[aria-label=本次授予能力]');s.value='view';s.dispatchEvent(new Event('change',{bubbles:true}));",
      );
      await input('[aria-label="独立授权原因"]', "Fictional storage failure reason");
      await input('[aria-label="授权核验摘要"]', "Fictional storage verified evidence");
      await evaluate("document.querySelector('input[name=independent]').click()");
      await click("提交独立授权");
      await until(async () => (await text()).includes("无法安全使用本机会话存储"));
      assert.equal(await evaluate("window.__entryPosts.length"), 0);
    });
    for (const mode of ["loss", "conflict", "success"])
      await scenario("explicit MOCK transport " + mode, async () => {
        await submit(mode);
        if (mode === "success") await until(async () => (await record()) === null);
        else
          await until(
            async () => (await record())?.state === (mode === "loss" ? "unknown" : "editing"),
          );
      });
    await scenario("late context and lookup cannot repopulate after blur", async () => {
      await evaluate("window.__holdContext=true");
      await click("重新核对咨询");
      await until(async () => (await evaluate("typeof window.__releaseContext")) === "function");
      await evaluate("window.dispatchEvent(new Event('blur'));window.__releaseContext()");
      await new Promise((r) => setTimeout(r, 100));
      assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
      assert.doesNotMatch(await text(), new RegExp(inquiry.reference));
      await evaluate("window.__holdContext=false;window.dispatchEvent(new Event('focus'))");
      await until(async () => (await text()).includes(inquiry.reference));
      await evaluate("window.__holdLookup=true");
      await input("input[type=email]", native.account.email);
      await click("核验客户");
      await until(async () => (await evaluate("typeof window.__releaseLookup")) === "function");
      await evaluate(
        "window.dispatchEvent(new Event('blur'));window.__releaseLookup();window.__holdLookup=false;window.dispatchEvent(new Event('focus'))",
      );
      await until(async () => (await text()).includes(inquiry.reference));
      await until(
        async () => (await evaluate("document.querySelector('input[type=email]')?.value")) === "",
      );
      assert.doesNotMatch(await text(), /客户 #|当前页无授权来源/);
    });
    await scenario(
      "other target unknown freezes new command and recovers only original",
      async () => {
        const target = { kind: "inquiry" as const, id: 2147483646 };
        const draft = beginAccessDraft(
          admin.id,
          native.account.id,
          target,
          {
            action: "grant",
            expectedActorID: admin.id,
            customerID: native.account.id,
            target,
            capability: "view",
            expected: { view: 0, confirm: 0 },
            origin: { kind: "independent" },
            reason: "Fictional original inquiry intent",
            evidence: "Fictional original verified evidence",
          },
          randomUUID(),
        );
        await evaluate(
          `sessionStorage.setItem(${key},${JSON.stringify(JSON.stringify({ ...draft, state: "unknown" }))})`,
        );
        await open();
        await until(async () => (await text()).includes("恢复记录与当前目标不符"));
        assert.equal(
          await evaluate("!!document.querySelector('input[type=email]')?.closest('[inert]')"),
          true,
        );
        assert.equal(await evaluate("!!document.querySelector('[aria-label=原授权请求]')"), false);
        await click("返回原授权目标恢复");
        await until(
          async () =>
            (await evaluate("location.search")) === "?access=inquiry&recoverInquiry=2147483646",
        );
        await until(async () => (await text()).includes("原操作身份与范围暂不可核验"));
        assert.equal((await record()).body, draft.body);
        assert.equal((await record()).operationKey, draft.operationKey);
        assert.equal(await evaluate("window.__entryPosts.length"), 0);
      },
    );
    await scenario("actual employee mismatch403 hides all context", async () => {
      await verify(native.account.email, "当前页无授权来源");
      await send("Network.setExtraHTTPHeaders", { headers: headers.op });
      await click("重新核对咨询");
      await until(async () => (await text()).includes("登录身份已失效"));
      assert.doesNotMatch(await text(), new RegExp(inquiry.reference + "|" + native.account.email));
      assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
    });
    await open();
    await evaluate(`sessionStorage.removeItem(${key})`);
    await open();
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: false } });
    const closed = await databaseFingerprints(pool);
    await open();
    await until(async () => (await text()).includes("客户中心未开放"));
    assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
    assert.doesNotMatch(await text(), /读取转换预检|提交独立授权/);
    assert.deepEqual(await databaseFingerprints(pool), closed);
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    const created = await p.create({
      collection: "service-cases",
      data: { inquiry: inquiry.id, title: "Fictional later case", stage: "received", revision: 1 },
    });
    const afterCreate = await databaseFingerprints(pool);
    await open();
    await verify(native.account.email, "当前页无授权来源");
    assert.equal(
      await evaluate(
        "document.querySelector('[aria-label=业务授权来源]').textContent.includes('咨询 #" +
          inquiry.id +
          "')",
      ),
      true,
    );
    assert.equal(
      (
        await pool.query(
          "SELECT count(*)::int AS n FROM customer_business_grants WHERE service_case_id=$1",
          [created.id],
        )
      ).rows[0].n,
      0,
    );
    assert.deepEqual(await databaseFingerprints(pool), afterCreate);
    console.log("PASS D3a2h closed customer center and later case do not grant new capabilities");
    await open(headers.op);
    await evaluate(`sessionStorage.removeItem(${key})`);
    await open(headers.op);
    await verify(native.account.email, "当前页无授权来源");
    await evaluate("window.dispatchEvent(new Event('blur'))");
    await until(async () => !(await text()).includes(inquiry.reference));
    await pool.query("UPDATE inquiries SET owner_id=NULL WHERE id=$1", [inquiry.id]);
    const transferred = await databaseFingerprints(pool);
    await evaluate("window.dispatchEvent(new Event('focus'))");
    await until(async () => (await text()).includes("咨询不可用"));
    assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
    assert.doesNotMatch(await text(), new RegExp(inquiry.reference));
    assert.deepEqual(await databaseFingerprints(pool), transferred);
    await pool.query("UPDATE inquiries SET owner_id=$2 WHERE id=$1", [inquiry.id, operator.id]);
    console.log("PASS D3a2h no draft blur, real owner transfer, focus404 and zero POST");
    await open(headers.op);
    await evaluate(`sessionStorage.removeItem(${key})`);
    await open(headers.op);
    await evaluate("window.__holdLookup=true");
    await input("input[type=email]", native.account.email);
    await click("核验客户");
    await until(async () => (await evaluate("typeof window.__releaseLookup")) === "function");
    await pool.query("UPDATE inquiries SET owner_id=NULL WHERE id=$1", [inquiry.id]);
    const deniedSource = await databaseFingerprints(pool);
    await evaluate("window.__releaseLookup()");
    await until(
      async () =>
        (await evaluate(
          "window.__entryStatuses.some(x=>x.url.includes('resource=grants')&&x.status===404)",
        )) === true,
    );
    await until(async () => !(await text()).includes(inquiry.reference));
    assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
    assert.deepEqual(await databaseFingerprints(pool), deniedSource);
    await pool.query("UPDATE inquiries SET owner_id=$2 WHERE id=$1", [inquiry.id, operator.id]);
    console.log("PASS D3a2h actual source404 withdraws parent context, not merely form");
    await send("Page.removeScriptToEvaluateOnNewDocument", {
      identifier: (stamp as { identifier?: string }).identifier,
    });
  });
}
