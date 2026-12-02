import { portalSubmitReady } from "./browser-readiness";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import assert from "node:assert/strict";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { portalPeerBrowser } from "./customer-portal-peer-browser";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
export async function scopedPortalHTTP(p: Payload, admin: Staff, base: string) {
  const a = await businessCustomer(p),
    b = await businessCustomer(p),
    f = await businessCase(p, admin);
  await businessGrant(p, admin, a.account.id, "service-case", f.c.id);
  const m = await businessCase(p, admin);
  await businessGrant(p, admin, a.account.id, "inquiry", m.inquiry.id);
  const conversation = await p.create({
    collection: "support-conversations",
    data: {
      visitorHash: randomUUID(),
      startKey: randomUUID(),
      locale: "en",
      mode: "human",
      status: "open",
      revision: 1,
      aiRevision: 1,
      inquiryLinks: [{ reference: m.inquiry.reference }],
    },
  });
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: a.account.id,
      inquiry: m.inquiry.id,
      conversation: conversation.id,
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      verificationReason: "Fictional message locator",
      active: true,
      dedupe: randomUUID(),
    },
  });
  for (let i = 0; i < 26; i++)
    await p.create({
      collection: "support-messages",
      data: {
        conversation: conversation.id,
        dedupe: randomUUID(),
        author: "staff",
        visibility: "public",
        text: "Public message " + i,
      },
    });
  const original = await p.findGlobal({ slug: "customer-settings" });
  try {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    const pool = (p.db as unknown as PostgresAdapter).pool,
      before = await databaseFingerprints(pool);
    const h = { cookie: "hua-customer=" + a.token };
    for (const path of [
      "/api/customer?resource=inquiries",
      "/api/customer?resource=notifications",
      "/api/business/customer?resource=cases",
      "/api/business/customer?resource=quotes&caseID=" + f.c.id,
    ]) {
      const good = await fetch(base + path + "&expectedCustomerID=" + a.account.id, { headers: h });
      assert.equal(good.status, 200);
      assert.equal(good.headers.get("cache-control"), "no-store");
      assert.equal(
        (await fetch(base + path + "&expectedCustomerID=" + b.account.id, { headers: h })).status,
        403,
      );
      assert.equal(
        (await fetch(base + path + "&expectedCustomerID=01", { headers: h })).status,
        400,
      );
    }
    await entryBrowserDriver(async ({ send, evaluate, until, click }) => {
      await send("Network.setExtraHTTPHeaders", { headers: h });
      await send("Page.navigate", { url: base + "/en/account" });
      const text = async () => String(await evaluate("document.body?.innerText||''"));
      await until(async () => (await text()).includes("Public case"));
      assert.doesNotMatch(await text(), /Private inquiry name|SECRET ARRANGEMENT/);
      assert.match(await text(), /View only/);
      await until(
        async () =>
          (await evaluate(
            "[...document.querySelectorAll('button')].some(b=>b.textContent==='Support messages'&&!b.disabled)",
          )) === true,
      );
      await click("Support messages");
      await until(async () => (await text()).includes("Public message"));
      assert.equal(await evaluate("document.querySelectorAll('input[type=checkbox]').length"), 0);
      await evaluate(
        "[...document.querySelectorAll('section')].find(s=>s.getAttribute('aria-label')===" +
          JSON.stringify("Support messages · " + m.inquiry.reference) +
          ").querySelectorAll('button')[1].focus()",
      );
      assert.equal(await evaluate("document.activeElement.textContent.trim()"), "Next");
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
      await until(async () => (await text()).includes("Public message 25"));
      assert.match(await text(), /Public case/);
      for (const width of [1440, 390]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 900,
          deviceScaleFactor: 1,
          mobile: false,
        });
        assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
        mkdirSync(".local/d3b", { recursive: true });
        const shot = await send("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: true,
        });
        writeFileSync(`.local/d3b/portal-${width}.png`, Buffer.from(shot.data!, "base64"));
      }
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(()=>{const native=fetch.bind(window);
        window.fetch=async(...args)=>{const r=await native(...args);const u=String(args[0]);
         if(u.includes('resource=cases')&&u.includes('expectedCustomerID=${a.account.id}'))
          return new Promise(resolve=>{window.__releaseCase=status=>resolve(status===401?new Response('{}',{status:401}):r)});
         return r;};})()`,
      });
      for (const status of [200, 401]) {
        await send("Network.setExtraHTTPHeaders", { headers: h });
        await send("Page.reload");
        await until(
          async () => (await evaluate("typeof window.__releaseCase==='function'")) === true,
        );
        await send("Network.setExtraHTTPHeaders", {
          headers: { cookie: "hua-customer=" + b.token },
        });
        await evaluate(
          "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
        );
        await until(async () => (await text()).includes(b.account.email));
        await evaluate(`window.__releaseCase(${status})`);
        await evaluate(
          "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
        );
        assert.ok((await text()).includes(b.account.email));
        assert.doesNotMatch(await text(), /Public case|Public message|View only/);
      }
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(()=>{const native=fetch.bind(window);window.__authVerify=0;
        window.fetch=async(...args)=>{const u=String(args[0]),i=args[1]||{};
         if(u==='/api/customer'&&!i.method)return new Response(JSON.stringify({available:true,authenticated:false}));
         if(u==='/api/customer'&&i.method==='POST'){
          const b=JSON.parse(i.body);if(b.action==='request')return new Response(JSON.stringify({handle:'MOCK-handle'}));
          if(b.action==='verify'){window.__authVerify++;return new Promise(resolve=>{window.__releaseAuth=()=>resolve(new Response('{}'))});}
         }return native(...args);};})()`,
      });
      await send("Page.navigate", { url: base + "/en/account?mockAuthLease=1" });
      await until(
        async () => (await evaluate("!!document.querySelector('input[type=email]')")) === true,
      );
      await evaluate(`(()=>{const e=document.querySelector('input[type=email]');
       Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'fictional@example.invalid');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await click("Send verification code");
      await until(
        async () =>
          (await evaluate("!!document.querySelector('input[autocomplete=one-time-code]')")) ===
          true,
      );
      await evaluate(`(()=>{const e=document.querySelector('input[autocomplete=one-time-code]');
       Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(e,'MOCK-code');e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
      await click("Verify and sign in");
      await until(async () => (await evaluate("window.__authVerify")) === 1);
      await evaluate(
        "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
      );
      assert.equal(await evaluate("!!document.querySelector('form')"), false);
      assert.equal(await evaluate("window.__authVerify"), 1);
      await evaluate("window.__releaseAuth()");
      await until(async () => (await evaluate(portalSubmitReady)) === true);
    });
    await portalPeerBrowser(
      base,
      { token: a.token, email: a.account.email },
      { token: b.token, email: b.account.email },
    );
    assert.deepEqual(await databaseFingerprints(pool), before);
    console.log(
      "PASS D3b1 identity-bound real200/403/400, view-only portal, message paging and account switch isolation",
    );
  } finally {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: original.enabled } });
  }
}
