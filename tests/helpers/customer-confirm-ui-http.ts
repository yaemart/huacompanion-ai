import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { clickPortalAuth } from "./browser-readiness";
export async function confirmUIHTTP(p: Payload, admin: Staff, base: string) {
  const a = await businessCustomer(p),
    b = await businessCustomer(p),
    legacy = await businessCustomer(p, false);
  const f = await businessCase(p, admin),
    g = await businessCase(p, admin, 26),
    view = await businessCase(p, admin);
  for (const [i, item] of [f, g, view].entries()) {
    await p.update({ collection: "service-cases", id: item.c.id, data: { title: "UI Case " + i } });
    item.quote = await p.update({
      collection: "service-quotes",
      id: item.quote.id,
      data: {
        title: "UI Quote " + i,
        lines: [{ label: "Public UI help", quantity: 1, unitMinor: 10000 }],
      },
    });
  }
  for (const q of g.quotes.slice(0, -1))
    await p.update({
      collection: "service-quotes",
      id: q.id,
      data: {
        title: "Older UI quote",
        lines: [{ label: "Older public help", quantity: 1, unitMinor: 10000 }],
      },
    });
  const own = await businessGrant(p, admin, a.account.id, "service-case", f.c.id);
  for (const item of [f, g]) {
    if (item !== f) await businessGrant(p, admin, a.account.id, "service-case", item.c.id);
    await businessGrant(p, admin, a.account.id, "service-case", item.c.id, "confirm-quote");
  }
  await businessGrant(p, admin, a.account.id, "service-case", view.c.id);
  await businessGrant(p, admin, b.account.id, "service-case", g.c.id);
  await businessGrant(p, admin, b.account.id, "service-case", g.c.id, "confirm-quote");
  await p.create({
    collection: "customer-inquiry-links",
    data: {
      customer: legacy.account.id,
      inquiry: g.inquiry.id,
      active: true,
      verificationReason: "Fictional UI legacy evidence",
      verifiedBy: admin.id,
      verifiedAt: new Date().toISOString(),
      dedupe: randomUUID(),
    },
  });
  const settings = await p.findGlobal({ slug: "customer-settings" });
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const pairs = { [f.quote.id]: f.c.id, [g.quote.id]: g.c.id };
  try {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    let before = await databaseFingerprints(pool);
    for (const [status, target] of [
      [403, f],
      [404, view],
      [409, f],
    ] as const) {
      const r = await fetch(base + "/api/business/customer", {
        method: "POST",
        headers: {
          cookie: "hua-customer=" + a.token,
          origin: base,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          action: "confirm",
          quote: target.quote.id,
          key: randomUUID(),
          expectedCustomerID: status === 403 ? b.account.id : a.account.id,
          expectedQuoteUpdatedAt:
            status === 409 ? "2000-01-01T00:00:00.000Z" : target.quote.updatedAt,
        }),
      });
      assert.equal(r.status, status);
    }
    assert.deepEqual(await databaseFingerprints(pool), before);
    await entryBrowserDriver(async (d) => {
      const { send, evaluate, until, click } = d;
      const headers = (token: string) =>
        send("Network.setExtraHTTPHeaders", { headers: { cookie: "hua-customer=" + token } });
      await send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await headers(a.token);
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(()=>{
        const native=fetch.bind(window),pairs=${JSON.stringify(pairs)};
        window.__mode='503';window.__posts=[];window.__held=[];window.__out=false;
        window.fetch=async(url,init={})=>{
          const u=String(url);
          if(u.startsWith('/api/customer?expectedCustomerID=')&&init.signal&&sessionStorage.getItem('hold-legacy-native')){
            window.__legacyNativeHeld=true;
            await new Promise(resolve=>{window.__releaseLegacyNative=()=>{sessionStorage.removeItem('hold-legacy-native');resolve()}});
          }
          if(u==='/api/business/customer'&&init.method==='POST'){
            const input=JSON.parse(init.body),saved=sessionStorage.getItem('hua-customer-quote-confirm:v1');
            window.__posts.push({body:init.body,saved,mode:window.__mode});
            const receipt=()=>Response.json({case:pairs[input.quote],quote:input.quote,duplicate:true});
            if(window.__mode==='hold')return new Promise(resolve=>window.__held.push(status=>resolve(status===200?receipt():new Response('{}',{status}))));
            if(window.__mode==='loss')throw new TypeError('MOCK response loss, no real commit');
            return window.__mode==='200'?receipt():new Response('{}',{status:Number(window.__mode)});
          }
          if(u==='/api/customer'&&init.method==='POST'&&JSON.parse(init.body).action==='logout'){
            window.__out=true;return Response.json({ok:true});
          }
          if(u==='/api/customer'&&!init.method&&window.__out)return Response.json({available:true,authenticated:false});
          if(u.startsWith('/api/customer?expectedCustomerID=')&&window.__badIdentity)return Response.json({available:true,authenticated:false,email:'contradiction',customerID:1,track:'v1'});
          return native(url,init);
        };
      })()`,
      });
      const text = async () => String(await evaluate("document.body?.innerText ?? ''"));
      const slot = async () =>
        (await evaluate("sessionStorage.getItem('hua-customer-quote-confirm:v1')")) as
          string | null;
      const posts = async () =>
        (await evaluate("window.__posts")) as { body: string; saved: string; mode: string }[];
      const section = (n: number) =>
        "[...document.querySelectorAll('section')].find(s=>s.getAttribute('aria-label')===" +
        JSON.stringify("Services and quotes · UI Case " + n + " · #" + [f, g, view][n].c.id) +
        ")";
      const page = async (n: number, next: boolean) => {
        const button = section(n) + ".querySelectorAll(':scope > button')[" + (next ? 1 : 0) + "]";
        await until(
          async () => (await evaluate("!!(" + button + ")&&!(" + button + ").disabled")) === true,
        );
        await evaluate(button + ".click()");
      };
      const choose = async (n: number) => {
        await until(async () => (await text()).includes("UI Case " + n));
        await evaluate(
          `(()=>{const a=[...document.querySelectorAll('article')].find(a=>a.querySelector('h3')?.textContent.includes('UI Case ${n}'));a.querySelector('button').click();})()`,
        );
        await until(
          async () =>
            (await evaluate(
              "!!(" + section(n) + ")&&(" + section(n) + ").getAttribute('aria-busy')==='false'",
            )) === true,
        );
        if (n === 1 && !(await text()).includes("UI Quote 1")) await page(n, true);
        await until(async () => (await text()).includes("UI Quote " + n));
      };
      const ready = async () =>
        until(
          async () =>
            (await evaluate(
              "!!document.querySelector('fieldset input')&&!document.querySelector('fieldset input').matches(':disabled')",
            )) === true,
        );
      const agree = async () => {
        await ready();
        await evaluate("document.querySelector('fieldset input').focus()");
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
          async () => (await evaluate("document.querySelector('fieldset input').checked")) === true,
        );
      };
      const start = async (n: number, mode: string) => {
        const count = (await posts()).length;
        await choose(n);
        await agree();
        await evaluate("window.__mode=" + JSON.stringify(mode));
        await click("Confirm this quote version");
        await until(async () => (await posts()).length === count + 1);
      };
      const unknown = async () =>
        until(async () => {
          const raw = await slot();
          return (
            !!raw &&
            JSON.parse(raw).state === "unknown" &&
            (await evaluate(
              "[...document.querySelectorAll('button')].some(b=>b.textContent==='Retry original confirmation'&&!b.disabled)",
            )) === true
          );
        });
      const mockSuccess = async () => {
        await evaluate("window.__mode='200'");
        await click("Retry original confirmation");
        await until(
          async () => (await slot()) === null && (await text()).includes("Quote confirmed."),
        );
      };
      await send("Page.navigate", { url: base + "/en/account" });
      await until(async () => (await text()).includes("UI Case 0"));
      await evaluate("sessionStorage.setItem('hua-customer-quote-confirm:v1','corrupt')");
      await send("Page.reload");
      await until(async () => (await text()).includes("Recovery unavailable. Contact our team."));
      assert.equal((await posts()).length, 0);
      assert.equal(await slot(), "corrupt");
      await evaluate("sessionStorage.removeItem('hua-customer-quote-confirm:v1')");
      await send("Page.reload");
      await choose(0);
      await ready();
      await evaluate(
        "window.__set=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='hua-customer-quote-confirm:v1')throw Error('MOCK denied storage');return window.__set.call(this,k,v)}",
      );
      await agree();
      await click("Confirm this quote version");
      await until(async () => (await text()).includes("Recovery unavailable. Contact our team."));
      assert.equal((await posts()).length, 0);
      assert.equal(await slot(), null);
      await evaluate("Storage.prototype.setItem=window.__set");
      await send("Page.reload");
      await choose(2);
      assert.equal(await evaluate("document.querySelectorAll('fieldset input').length"), 0);
      await choose(1);
      await agree();
      await page(1, false);
      await until(async () => (await text()).includes("Older UI quote"));
      assert.equal(await evaluate("document.querySelectorAll('fieldset input').length"), 0);
      await page(1, true);
      await until(async () => (await text()).includes("UI Quote 1"));
      await ready();
      assert.equal(await evaluate("document.querySelector('fieldset input').checked"), false);
      await choose(0);
      await ready();
      assert.equal(await evaluate("document.querySelector('fieldset input').checked"), false);
      assert.equal(await evaluate("document.querySelector('fieldset button').disabled"), true);
      await evaluate(
        "Object.values(document.querySelector('fieldset button')).find(v=>v&&typeof v.onClick==='function').onClick()",
      );
      assert.equal((await posts()).length, 0);
      for (const width of [1440, 390]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: false,
        });
        assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
        await evaluate(
          "document.querySelector('fieldset').scrollIntoView({block:'center',behavior:'instant'})",
        );
        await until(
          async () =>
            (await evaluate(
              "(()=>{const r=document.querySelector('fieldset').getBoundingClientRect();return r.top>=0&&r.bottom<=innerHeight})()",
            )) === true,
        );
        mkdirSync(".local/d3b2b2", { recursive: true });
        const shot = await send("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: false,
        });
        writeFileSync(`.local/d3b2b2/confirm-${width}.png`, Buffer.from(shot.data!, "base64"));
      }
      await agree();
      await evaluate("window.__mode='hold'");
      await evaluate(
        "window.__originalClick=Object.values(document.querySelector('fieldset button')).find(v=>v&&typeof v.onClick==='function').onClick;document.querySelector('fieldset button').focus()",
      );
      await send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Enter",
        code: "Enter",
        text: "\r",
        unmodifiedText: "\r",
        windowsVirtualKeyCode: 13,
      });
      await send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
      });
      await until(async () => (await posts()).length === 1);
      await evaluate("window.__originalClick();window.__originalClick()");
      await until(async () => (await posts()).length === 1);
      const first = (await posts())[0];
      assert.equal(JSON.parse(first.saved).body, first.body);
      assert.equal(JSON.parse(first.saved).state, "pending");
      await choose(1);
      assert.equal(
        await evaluate("document.querySelector('fieldset input').matches(':disabled')"),
        true,
      );
      await evaluate(
        "Object.values(document.querySelector('fieldset button')).find(v=>v&&typeof v.onClick==='function').onClick()",
      );
      assert.equal((await posts()).length, 1);
      await evaluate("window.__held[0](503)");
      await unknown();
      await choose(0);
      assert.equal(await evaluate("document.querySelector('fieldset input').checked"), false);
      await mockSuccess();
      assert.deepEqual(
        (await posts()).map((x) => x.body),
        [first.body, first.body],
      );
      // MOCK loss, no server commit: reload must use precisely the previous body/key.
      await start(0, "loss");
      await unknown();
      const lost = JSON.parse((await slot())!).body;
      await send("Page.reload");
      await until(async () => (await text()).includes("Retry original confirmation"));
      await click("Retry original confirmation");
      await until(async () => (await posts()).length === 1);
      await unknown();
      assert.equal((await posts())[0].body, lost);
      await mockSuccess();
      // A known409 may be abandoned only for an actual fresh read and a fresh checkbox.
      await start(0, "409");
      await until(async () => (await text()).includes("Review updated quote"));
      const rejected = JSON.parse((await slot())!);
      assert.deepEqual(await databaseFingerprints(pool), before);
      const updated = await p.update({
        collection: "service-quotes",
        id: f.quote.id,
        data: { terms: "Updated UI terms" },
      });
      before = await databaseFingerprints(pool);
      const count = (await posts()).length;
      await click("Review updated quote");
      await choose(0);
      await ready();
      assert.ok((await text()).includes("Updated UI terms"));
      assert.equal(await evaluate("document.querySelector('fieldset input').checked"), false);
      assert.equal((await posts()).length, count);
      await agree();
      await evaluate("window.__mode='503'");
      await click("Confirm this quote version");
      await unknown();
      const renewed = JSON.parse((await slot())!);
      assert.notEqual(renewed.key, rejected.key);
      assert.equal(JSON.parse(renewed.body).expectedQuoteUpdatedAt, updated.updatedAt);
      await evaluate("window.__mode='409'");
      const before409 = (await posts()).length;
      await click("Retry original confirmation");
      await until(async () => (await posts()).length === before409 + 1);
      await unknown();
      assert.equal(JSON.parse((await slot())!).body, renewed.body);
      assert.doesNotMatch(await text(), /Review updated quote/);
      await mockSuccess();
      // Late former refusal/success is fenced after switching account, including A-B-A.
      for (const status of [403, 200]) {
        await start(0, "hold");
        const heldIndex = Number(await evaluate("window.__held.length")) - 1;
        await headers(b.token);
        await evaluate(
          "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
        );
        await until(async () => (await text()).includes(b.account.email));
        if (status === 200) {
          await headers(a.token);
          await evaluate(
            "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
          );
          await until(async () => (await text()).includes(a.account.email));
        }
        await start(status === 200 ? 0 : 1, "503");
        await unknown();
        const newer = await slot();
        await evaluate(`window.__held[${heldIndex}](${status})`);
        await evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
        assert.equal(await slot(), newer);
        assert.ok((await text()).includes(status === 200 ? a.account.email : b.account.email));
        await mockSuccess();
        await headers(a.token);
        await evaluate(
          "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
        );
        await until(async () => (await text()).includes(a.account.email));
      }
      await start(0, "503");
      await unknown();
      const malformedOriginal = JSON.parse((await slot())!);
      const malformedCount = (await posts()).length;
      await evaluate("window.__badIdentity=true");
      await click("Retry original confirmation");
      await until(async () => !(await text()).includes(a.account.email));
      const malformedRetained = JSON.parse((await slot())!);
      assert.equal(malformedRetained.body, malformedOriginal.body);
      assert.equal(malformedRetained.key, malformedOriginal.key);
      assert.equal((await posts()).length, malformedCount);
      await evaluate("window.__badIdentity=false");
      await click("Refresh");
      await until(async () => (await text()).includes(a.account.email));
      await unknown();
      await evaluate(
        "window.__remove=Storage.prototype.removeItem;Storage.prototype.removeItem=function(k){if(k!=='hua-customer-quote-confirm:v1')window.__remove.call(this,k)}",
      );
      await clickPortalAuth(d, "Sign out");
      await until(
        async () =>
          (await evaluate(
            "window.__out&&document.querySelector('button[type=submit]')?.disabled===false",
          )) === true,
      );
      assert.equal(await slot(), "blocked");
      await evaluate(
        "window.__out=false;window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
      );
      await until(async () => (await text()).includes("Unable to complete."));
      assert.doesNotMatch(await text(), /UI Case|UI Quote/);
      await evaluate("Storage.prototype.removeItem=window.__remove");
      await click("Refresh");
      await until(async () => (await text()).includes(a.account.email));
      assert.equal(await slot(), null);
      await send("Page.navigate", { url: base + "/en/account" });
      await start(0, "503");
      await unknown();
      const inaccessible = JSON.parse((await slot())!);
      assert.deepEqual(await databaseFingerprints(pool), before);
      await p.update({
        collection: "customer-grant-sources",
        id: own.source.id,
        context: { customerAccessWriteToken },
        data: {
          revokedAt: new Date().toISOString(),
          revokedBy: admin.id,
          revocationReason: "Fictional UI view revoked",
        },
      });
      before = await databaseFingerprints(pool);
      const oldCount = (await posts()).length;
      await click("Retry original confirmation");
      await until(async () => (await text()).includes("Recovery unavailable. Contact our team."));
      assert.equal(JSON.parse((await slot())!).body, inaccessible.body);
      assert.equal((await posts()).length, oldCount);
      for (let i = 0; i < 2; i++) {
        await click("Refresh");
        await until(async () => (await text()).includes("Recovery unavailable. Contact our team."));
        assert.ok((await text()).includes(a.account.email));
        assert.ok((await text()).includes("Sign out"));
        await choose(1);
        await until(async () => (await text()).includes("UI Quote 1"));
        assert.doesNotMatch(await text(), /UI Quote 0/);
        assert.equal(
          await evaluate("[...document.querySelectorAll('fieldset')].every(f=>f.disabled)"),
          true,
        );
        assert.equal(JSON.parse((await slot())!).body, inaccessible.body);
        assert.equal((await posts()).length, oldCount);
      }
      // Current scope404 leaves original key; native account change removes foreign recovery.
      await headers(b.token);
      await click("Refresh");
      await until(async () => (await text()).includes(b.account.email));
      assert.equal(await slot(), null);
      // Legacy now uses its explicit strict adapter; historical three-field service remains tested.
      await headers(legacy.token);
      await evaluate("sessionStorage.setItem('hold-legacy-native','1')");
      await send("Page.navigate", { url: base + "/en/account" });
      await until(async () => (await text()).includes("UI Quote 1"));
      await until(async () => (await evaluate("window.__legacyNativeHeld")) === true);
      assert.equal(
        await evaluate("document.querySelector('fieldset input').matches(':disabled')"),
        true,
      );
      const submission = (async () => {
        await agree();
        await click("Confirm this quote version");
      })().then(
        () => ({ error: undefined }),
        (error: unknown) => ({ error }),
      );
      await evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
      assert.equal((await posts()).length, 0, "no confirmation before native identity proof");
      await evaluate("window.__releaseLegacyNative()");
      assert.equal((await submission).error, undefined);
      await until(async () => (await posts()).length === 1);
      assert.deepEqual(Object.keys(JSON.parse((await posts())[0].body)).sort(), [
        "action",
        "confirmationTrack",
        "expectedCustomerID",
        "expectedQuoteUpdatedAt",
        "key",
        "quote",
      ]);
      assert.equal(JSON.parse((await posts())[0].body).confirmationTrack, "legacy");
      assert.deepEqual(await databaseFingerprints(pool), before);
    });
    console.log(
      "PASS D3b2b2 real native reads/reject403/404/409/zero writes; " +
        "MOCK loss/strict replay/new409 consent/unknown409/late403+200 A-B-A/logout; " +
        "legacy explicit adapter;1440/390/native keyboard",
    );
  } finally {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: settings.enabled } });
  }
}
