import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { cutoverFixture } from "./customer-cutover-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { accessRecoveryKey } from "../../src/components/customer/access-recovery";
import { beginAccessDraft } from "../../src/components/customer/access-draft";
import { randomUUID } from "node:crypto";
export async function cutoverPreparation(
  p: Payload,
  admin: Staff,
  base: string,
  headers: { admin: Record<string, string>; op: Record<string, string> },
  operatorID: number,
) {
  const actor = { id: admin.id, headers: new Headers(headers.admin) };
  const f = await cutoverFixture(p, admin, actor),
    empty = await cutoverFixture(p, admin, actor, false);
  const extra = await cutoverFixture(p, admin, actor);
  await p.update({
    collection: "customer-inquiry-links",
    id: extra.links[0].id,
    data: { customer: f.customer.id },
  });
  const second = extra.serviceCase!;
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const original = await p.findGlobal({ slug: "customer-settings" });
  try {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    const before = await databaseFingerprints(pool);
    const url =
      base +
      `/api/customer/access?resource=cutover-preview&customerID=${f.customer.id}&expectedActorID=${admin.id}`;
    const good = await fetch(url, { headers: headers.admin });
    assert.equal(good.status, 200);
    assert.equal(good.headers.get("cache-control"), "no-store");
    assert.deepEqual(
      (await good.json()).cases,
      [f.serviceCase!.id, second.id].sort((a, b) => a - b),
    );
    for (const [u, h, status] of [
      [url, headers.op, 403],
      [
        url.replace(`expectedActorID=${admin.id}`, `expectedActorID=${operatorID}`),
        headers.op,
        403,
      ],
      [url.replace(`customerID=${f.customer.id}`, "customerID=2147483647"), headers.admin, 404],
      [url, {}, 401],
    ] as const) {
      const r = await fetch(u, { headers: h });
      assert.equal(r.status, status);
      assert.equal(r.headers.get("cache-control"), "no-store");
      assert.deepEqual(await databaseFingerprints(pool), before);
    }
    assert.deepEqual(await databaseFingerprints(pool), before);
    await entryBrowserDriver(async ({ send, evaluate, until, click }) => {
      const key = JSON.stringify(accessRecoveryKey),
        text = async () => String(await evaluate("document.body.innerText"));
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(()=>{
        const native=fetch.bind(window);window.__cutPosts=[];window.__cutStatuses=[];
        window.fetch=async(...a)=>{const u=String(a[0]),i=a[1]||{};let body={};try{body=JSON.parse(i.body||'{}');}catch{}
          if(i.method==='POST')window.__cutPosts.push(body);
          const r=await native(...a);window.__cutStatuses.push({u,status:r.status});
          if(u.includes('resource=cutover-preview')){
            if(window.__cutMode==='hold')return new Promise(resolve=>{window.__cutRelease=()=>resolve(r);});
            if(window.__cutMode==='404'||window.__cutMode==='503')return new Response('{}',{status:Number(window.__cutMode)});
            const d=await r.clone().json();
            if(window.__cutMode==='malformed')d.cases=[];
            if(window.__cutMode==='bad-enum'){d.links[0].messageState=['available'];d.links[0].conversationID=null;}
            if(window.__cutMode==='bad-message'){d.links[0].messageState='available';
              d.links.push({...d.links[0],legacyLinkID:2147483647,messageState:'unavailable'});}
            if(window.__cutMode==='bad-date')d.asOf='2026-02-30T00:00:00.000Z';
            if(window.__cutMode==='blocked'){d.blocked=[{code:'capacity',referenceID:null}];d.links=[];d.cases=[];d.reviewCases=[];}
            if(['malformed','blocked','bad-enum','bad-message','bad-date'].includes(window.__cutMode))return new Response(JSON.stringify(d),{status:200});
          }return r;
        };})()`,
      });
      async function input(selector: string, value: string) {
        await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
        await send("Input.insertText", { text: value });
      }
      async function open(which = f) {
        await send("Network.setExtraHTTPHeaders", { headers: headers.admin });
        await send("Page.navigate", {
          url: base + "/business-center?inquiryID=" + which.inquiry.id,
        });
        await until(
          async () => (await evaluate("!!document.querySelector('input[type=email]')")) === true,
        );
        await input("input[type=email]", which.customer.email);
        await click("核验客户");
        await until(async () => (await text()).includes("旧授权转换预检"));
      }
      async function preview() {
        await click("读取转换预检");
        await until(
          async () =>
            (await evaluate("!!document.querySelector('[aria-label=转换准备原因]')")) === true,
        );
      }
      async function checkNoWrites() {
        assert.equal(
          await evaluate("window.__cutPosts.filter(x=>x.action==='apply-cutover').length"),
          0,
        );
        assert.equal(
          await evaluate(
            "[...document.querySelectorAll('button')].filter(b=>b.textContent.includes('应用转换')).every(b=>b.disabled)",
          ),
          true,
        );
        assert.deepEqual(await databaseFingerprints(pool), before);
      }
      async function group(name: string, run: () => Promise<void>) {
        await open();
        try {
          await run();
          await checkNoWrites();
        } catch (e) {
          mkdirSync(".local/d3a2i", { recursive: true });
          writeFileSync(
            ".local/d3a2i/failure.json",
            JSON.stringify(
              { name, text: await text(), statuses: await evaluate("window.__cutStatuses") },
              null,
              2,
            ),
          );
          throw e;
        }
        console.log("PASS D3a2i1 browser " + name);
      }
      await group("real preview zero default selections and per-case evidence", async () => {
        await preview();
        assert.equal(
          await evaluate("document.querySelectorAll('[data-cutover-case]:checked').length"),
          0,
        );
        assert.equal(await evaluate("document.querySelectorAll('[data-cutover-case]').length"), 2);
        await evaluate("document.querySelector('[data-cutover-case]').click()");
        await input('[aria-label="转换准备原因"]', "Fictional conversion review reason");
        assert.match(await text(), /准备材料尚未齐备/);
        await input(
          '[aria-label="服务单确认准备证据"]',
          "Fictional unique evidence never persisted",
        );
        await until(async () => (await text()).includes("准备材料已齐备"));
        assert.match(await text(), /固定查看目标：4/);
        assert.match(await text(), /明确确认意向：1/);
        assert.match(await text(), /其余待核：1/);
        assert.equal(
          await evaluate(
            "JSON.stringify({...sessionStorage,...localStorage}).includes('Fictional unique evidence')",
          ),
          false,
        );
        await preview();
        assert.equal(
          await evaluate("document.querySelector('[aria-label=转换准备原因]').value"),
          "",
        );
        assert.equal(
          await evaluate("document.querySelectorAll('[data-cutover-case]:checked').length"),
          0,
        );
        for (const width of [1440, 390]) {
          await send("Emulation.setDeviceMetricsOverride", {
            width,
            height: 950,
            deviceScaleFactor: 1,
            mobile: false,
          });
          assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
          const shot = await send("Page.captureScreenshot", { format: "png" });
          mkdirSync(".local/d3a2i", { recursive: true });
          writeFileSync(`.local/d3a2i/prepare-${width}.png`, Buffer.from(shot.data!, "base64"));
        }
        await evaluate("document.querySelector('[data-cutover-case]').focus()");
        await send("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: " ",
          code: "Space",
          windowsVirtualKeyCode: 32,
        });
        await send("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: " ",
          code: "Space",
          windowsVirtualKeyCode: 32,
        });
        await until(
          async () =>
            (await evaluate("document.querySelector('[data-cutover-case]').checked")) === true,
        );
      });
      for (const mode of [
        "malformed",
        "blocked",
        "404",
        "503",
        "bad-enum",
        "bad-message",
        "bad-date",
      ])
        await group("MOCK " + mode + " removes complete preparation", async () => {
          await preview();
          await evaluate(`window.__cutMode=${JSON.stringify(mode)}`);
          await click("读取转换预检");
          await until(async () =>
            (await text()).includes(mode === "blocked" ? "存在阻断项" : "转换预检暂不可用"),
          );
          assert.equal(
            await evaluate("!!document.querySelector('[aria-label=转换准备原因]')"),
            false,
          );
        });
      await group("blur and late response cannot restore preparation", async () => {
        await preview();
        await input('[aria-label="转换准备原因"]', "Fictional transient reason");
        await evaluate("window.__cutMode='hold'");
        await click("读取转换预检");
        await until(
          async () => (await evaluate("typeof window.__cutRelease==='function'")) === true,
        );
        await evaluate(
          "window.dispatchEvent(new Event('blur'));window.__cutRelease();window.dispatchEvent(new Event('focus'))",
        );
        await until(
          async () => (await evaluate("!!document.querySelector('input[type=email]')")) === true,
        );
        assert.doesNotMatch(await text(), /Fictional transient reason|准备材料已齐备/);
        assert.equal(
          await evaluate("!!document.querySelector('[aria-label=转换准备原因]')"),
          false,
        );
        await input("input[type=email]", f.customer.email);
        await click("核验客户");
        await until(async () => (await text()).includes("旧授权转换预检"));
      });
      await group("A B A customer switches clear all preparation", async () => {
        await preview();
        await input('[aria-label="转换准备原因"]', "Fictional A material");
        await click("更换客户");
        await input("input[type=email]", empty.customer.email);
        await click("核验客户");
        await until(async () => (await text()).includes("旧授权转换预检"));
        await preview();
        assert.equal(await evaluate("document.querySelectorAll('[data-cutover-case]').length"), 0);
        assert.match(await text(), /固定查看目标：1/);
        await click("更换客户");
        await input("input[type=email]", f.customer.email);
        await click("核验客户");
        await until(async () => (await text()).includes("旧授权转换预检"));
        await preview();
        assert.equal(
          await evaluate("document.querySelector('[aria-label=转换准备原因]').value"),
          "",
        );
      });
      await group("real identity403 withdraws parent and preparation", async () => {
        await preview();
        await send("Network.setExtraHTTPHeaders", { headers: headers.op });
        await click("读取转换预检");
        await until(async () => (await text()).includes("登录身份已失效"));
        assert.equal(
          await evaluate("!!document.querySelector('[aria-label=转换准备原因]')"),
          false,
        );
        assert.equal(
          await evaluate(
            "window.__cutStatuses.some(x=>x.u.includes('cutover-preview')&&x.status===403)",
          ),
          true,
        );
      });
      for (const other of [false, true])
        await group(
          `unknown ${other ? "other" : "same"} target freezes preparation without replacing recovery slot`,
          async () => {
            const t = { kind: "inquiry" as const, id: other ? empty.inquiry.id : f.inquiry.id },
              operationKey = randomUUID();
            const d = beginAccessDraft(
              admin.id,
              f.customer.id,
              t,
              {
                action: "grant",
                customerID: f.customer.id,
                expectedActorID: admin.id,
                target: t,
                capability: "view",
                expected: { view: 0, confirm: 0 },
                origin: { kind: "independent" },
                reason: "Fictional recovery reason",
                evidence: "Fictional recovery evidence",
              },
              operationKey,
            );
            const raw = JSON.stringify({ ...d, state: "unknown" });
            await evaluate(`sessionStorage.setItem(${key},${JSON.stringify(raw)})`);
            await send("Page.reload");
            if (other) await until(async () => (await text()).includes("恢复记录与当前目标不符"));
            else
              await until(
                async () =>
                  (await evaluate("!!document.querySelector('[aria-label=原授权请求]')")) === true,
              );
            assert.equal(
              await evaluate("!!document.querySelector('input[type=email]')?.closest('[inert]')"),
              true,
            );
            assert.equal(await evaluate(`sessionStorage.getItem(${key})`), raw);
            assert.equal(
              await evaluate("!!document.querySelector('[aria-label=转换准备原因]')"),
              false,
            );
            assert.equal(await evaluate("window.__cutPosts.length"), 0);
            await evaluate(`sessionStorage.removeItem(${key})`);
            await open();
          },
        );
    });
    console.log("PASS D3a2i1 actual HTTP admin scope/no-store and preparation zero writes");
  } finally {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: original.enabled } });
  }
}
