import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { importedFixture } from "./customer-imported-cases";
import { databaseFingerprints } from "./database-fingerprints";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { beginAccessDraft } from "../../src/components/customer/access-draft";
import { createAccessRecovery } from "../../src/components/customer/access-recovery";
import { cutoverIntegrity } from "../../src/components/customer/cutover-draft";
import { randomUUID } from "node:crypto";
import { parseImportedPreview } from "../../src/components/customer/imported-revoke";
export async function importedRevokeHTTP(
  p: Payload,
  admin: Staff,
  base: string,
  headers: { admin: Record<string, string>; op: Record<string, string> },
) {
  const f = await importedFixture(p, admin, { id: admin.id, headers: new Headers(headers.admin) });
  const q = `/api/customer/access?resource=imported-link-preview&customerID=${f.customer.id}&legacyLinkID=${f.links[0].id}&expectedActorID=${admin.id}`;
  const original = await p.findGlobal({ slug: "customer-settings" });
  const pool = (p.db as unknown as PostgresAdapter).pool;
  try {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    const before = await databaseFingerprints(pool);
    const r = await fetch(base + q, { headers: headers.admin });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const preview = parseImportedPreview(await r.json(), f.customer.id);
    assert.ok(preview, "real preview must provide strict expected per-target revisions");
    assert.equal(preview.changedCount, 2);
    for (const denied of [false, true]) {
      const snapshot = { ...preview, legacyLinkID: denied ? preview.legacyLinkID : 2147483647 };
      const d = beginAccessDraft(
        admin.id,
        f.customer.id,
        { kind: "inquiry", id: f.inquiry.id },
        { ...f.revoke, legacyLinkID: snapshot.legacyLinkID },
        randomUUID(),
        undefined,
        undefined,
        snapshot,
      );
      d.cutoverSeal = await cutoverIntegrity(d);
      let raw: string | null = JSON.stringify({ ...d, state: "unknown" });
      const statuses: number[] = [];
      const engine = createAccessRecovery({
        staffID: admin.id,
        storage: {
          getItem: () => raw,
          setItem: (_k, v) => {
            raw = v;
          },
          removeItem: () => {
            raw = null;
          },
        },
        changed: () => {},
        expired: () => {},
        request: async (url, init) => {
          const response = await fetch(base + url, {
            ...init,
            headers: denied ? headers.op : headers.admin,
          });
          statuses.push(response.status);
          return response;
        },
      });
      await engine.load({ kind: "inquiry", id: f.inquiry.id });
      assert.deepEqual(statuses, denied ? [403] : [200, 404]);
      assert.equal(engine.snapshot().draft, undefined);
      assert.equal(engine.snapshot().canRetry, false);
      assert.equal(raw === null, denied);
      engine.dispose();
      assert.deepEqual(await databaseFingerprints(pool), before);
    }
    await entryBrowserDriver(async ({ send, evaluate, until, click }) => {
      await send("Network.setExtraHTTPHeaders", { headers: headers.admin });
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(()=>{
       const native=fetch.bind(window);window.__groupPosts=[];window.__groupStatus=[];window.__groupScopes=[];window.__groupLoss=0;
       window.fetch=async(...args)=>{const u=String(args[0]),init=args[1]||{};
        const body=init.body?JSON.parse(init.body):{};
        if(u.includes('sourceID=')&&window.__groupMode==='scope404')args[0]=u.replace(/sourceID=[0-9]+/,'sourceID=2147483647');
        const r=await native(...args);if(u.includes('sourceID='))window.__groupScopes.push(r.status);
        if(body.action==='revoke-imported-link'){
         window.__groupPosts.push(init.body);window.__groupStatus.push(r.status);
         if(window.__groupMode==='loss'){window.__groupLoss++;throw Error('MOCK response loss');}
         if(['wrong','success'].includes(window.__groupMode)){
          const p=${JSON.stringify(preview)};
          const receipts=p.targets.map(t=>({customerID:p.customerID,target:{kind:t.kind,id:t.id},
           changedCount:t.changedCount,revisions:t.revisions,replayed:true}));
          if(window.__groupMode==='wrong')receipts[0].target.id=2147483647;
          return new Response(JSON.stringify(receipts),{status:200});
         }
        }
        if(u.includes('imported-link-preview')&&window.__groupMode==='hold')
         return new Promise(resolve=>{window.__groupRelease=()=>resolve(r)});
        return r;
       };})()`,
      });
      const text = async () => String(await evaluate("document.body?.innerText ?? ''"));
      const form = "document.querySelector('[aria-label=整组导入来源撤销]')";
      const readyRetry = () =>
        until(
          async () =>
            (await evaluate(
              "[...document.querySelectorAll('button')].some(b=>b.textContent.trim()==='按原请求重试'&&!b.disabled)",
            )) === true,
        );
      const field = async (label: string, value: string) =>
        evaluate(`(()=>{const el=document.querySelector('[aria-label="${label}"]');
        const proto=el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLSelectElement.prototype;
        Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)});
        el.dispatchEvent(new Event('change',{bubbles:true}));el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await send("Page.navigate", { url: base + "/business-center?inquiryID=" + f.inquiry.id });
      await until(async () => (await text()).includes("客户已验证邮箱"));
      await evaluate(`(()=>{const el=document.querySelector('input[type=email]');
       Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(f.customer.email)});
       el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await click("核验客户");
      await until(async () => (await evaluate(`!!${form}`)) === true);
      assert.equal(await evaluate(`${form}.querySelector('input[type=checkbox]').checked`), false);
      assert.equal(await evaluate(`${form}.querySelector('button[type=submit]').disabled`), true);
      assert.equal(await evaluate(`${form}.querySelector('select').value`), "");
      assert.equal(await evaluate("sessionStorage.getItem('hua.customer.access-draft')"), null);
      await until(
        async () => Number(await evaluate(`${form}.querySelector('select').options.length`)) > 1,
      );
      const source = String(await evaluate(`${form}.querySelector('select').options[1].value`));
      await field("整组导入来源", source);
      await evaluate("window.__groupMode='hold'");
      await click("读取整组撤销影响");
      await until(
        async () => (await evaluate("typeof window.__groupRelease==='function'")) === true,
      );
      await evaluate(
        "window.dispatchEvent(new Event('blur'));window.__groupRelease();window.dispatchEvent(new Event('focus'));window.__groupMode=''",
      );
      await until(
        async () => (await evaluate("!!document.querySelector('input[type=email]')")) === true,
      );
      assert.equal(await evaluate("!!document.querySelector('[aria-label=整组撤销影响]')"), false);
      await evaluate(`(()=>{const el=document.querySelector('input[type=email]');
       Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(f.customer.email)});
       el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await click("核验客户");
      await until(
        async () => Number(await evaluate(`${form}?.querySelector('select')?.options.length`)) > 1,
      );
      await field("整组导入来源", source);
      await click("读取整组撤销影响");
      await until(async () => (await text()).includes("整组将移除 2 条来源"));
      await field("整组撤销原因", "Fictional reviewed full imported group removal");
      await evaluate(`${form}.querySelector('input[type=checkbox]').focus()`);
      await send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: " ",
        code: "Space",
        text: " ",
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
          (await evaluate(`${form}.querySelector('button[type=submit]').disabled`)) === false,
      );
      mkdirSync(".local/d3a2j", { recursive: true });
      for (const width of [1440, 390]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false,
        });
        await evaluate(`${form}.scrollIntoView({block: 'start'})`);
        assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
        const clip = await evaluate(
          `(()=>{const r=${form}.getBoundingClientRect();return {x:0,y:r.top+scrollY,width:innerWidth,height:Math.min(900,r.height),scale:1}})()`,
        );
        const shot = await send("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: true,
          clip,
        });
        writeFileSync(`.local/d3a2j/group-${width}.png`, Buffer.from(shot.data!, "base64"));
      }
      await evaluate("window.__groupMode='loss'");
      await evaluate(
        `${form}.querySelector('button[type=submit]').click();${form}.querySelector('button[type=submit]').click()`,
      );
      await until(async () => (await evaluate("window.__groupStatus.length")) === 1);
      assert.deepEqual(await evaluate("window.__groupStatus"), [503]);
      assert.equal(await evaluate("window.__groupLoss"), 1);
      await until(
        async () =>
          (await evaluate(
            "JSON.parse(sessionStorage.getItem('hua.customer.access-draft')||'null')?.state",
          )) === "unknown",
      );
      const raw = String(await evaluate("sessionStorage.getItem('hua.customer.access-draft')"));
      const d = JSON.parse(raw);
      assert.equal(d.state, "unknown");
      assert.deepEqual(d.imported, preview);
      assert.equal(JSON.parse(d.body).legacyLinkID, preview.legacyLinkID);
      assert.deepEqual(await databaseFingerprints(pool), before);
      const editing = JSON.stringify({ ...d, state: "editing" });
      await evaluate(
        `sessionStorage.setItem('hua.customer.access-draft',${JSON.stringify(editing)})`,
      );
      await send("Page.reload");
      await until(
        async () =>
          (await evaluate("document.querySelector('[aria-label=原授权请求]')?.value")) === d.body,
      );
      await evaluate(`(()=>{const el=document.querySelector('input[type=email]');
       Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(f.customer.email)});
       el.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await click("核验客户");
      await until(
        async () => Number(await evaluate(`${form}?.querySelector('select')?.options.length`)) > 1,
      );
      await field("整组导入来源", source);
      await evaluate("window.__groupMode='scope404'");
      await click("读取整组撤销影响");
      await until(async () => (await evaluate("window.__groupScopes.includes(404)")) === true);
      await until(
        async () =>
          (await evaluate("!!document.querySelector('[aria-label=原授权请求]')")) === false,
      );
      const preserved = JSON.parse(
        String(await evaluate("sessionStorage.getItem('hua.customer.access-draft')")),
      );
      assert.equal(preserved.operationKey, d.operationKey);
      assert.equal(preserved.body, d.body);
      await evaluate(`sessionStorage.setItem('hua.customer.access-draft',${JSON.stringify(raw)})`);
      await send("Page.reload");
      await until(
        async () =>
          (await evaluate("document.querySelector('[aria-label=原授权请求]')?.value")) === d.body,
      );
      await readyRetry();
      await click("按原请求重试");
      await until(async () => (await evaluate("window.__groupStatus.length")) === 1);
      assert.deepEqual(await evaluate("window.__groupStatus"), [503]);
      assert.equal(await evaluate("window.__groupPosts[0]"), d.body);
      await evaluate("window.__groupMode='wrong'");
      await readyRetry();
      await click("按原请求重试");
      await until(async () => (await evaluate("window.__groupPosts.length")) === 2);
      assert.ok(await evaluate("sessionStorage.getItem('hua.customer.access-draft')"));
      await evaluate("window.__groupMode='success'");
      await readyRetry();
      await click("按原请求重试");
      await until(
        async () =>
          (await evaluate("sessionStorage.getItem('hua.customer.access-draft')")) === null,
      );
      assert.deepEqual(await databaseFingerprints(pool), before);
      await evaluate(`sessionStorage.setItem('hua.customer.access-draft',${JSON.stringify(raw)})`);
      await send("Network.setExtraHTTPHeaders", { headers: headers.op });
      await send("Page.reload");
      await until(
        async () =>
          (await evaluate("sessionStorage.getItem('hua.customer.access-draft')")) === null,
      );
      assert.equal(await evaluate("!!document.querySelector('[aria-label=原授权请求]')"), false);
      console.log(
        "PASS D3a2j actual preview503/reload原键、MOCK exact receipt、换员工、1440/390/native keyboard",
      );
    });
    assert.deepEqual(await databaseFingerprints(pool), before);
  } finally {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: original.enabled } });
  }
}
