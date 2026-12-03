import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { databaseFingerprints } from "./database-fingerprints";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
export async function legacyRecoveryHTTP(p: Payload, admin: Staff, base: string) {
  const a = await businessCustomer(p, false),
    b = await businessCustomer(p, false);
  const f = await businessCase(p, admin),
    g = await businessCase(p, admin);
  for (const [i, item] of [f, g].entries()) {
    await p.update({
      collection: "service-cases",
      id: item.c.id,
      data: { title: "Legacy Case " + i },
    });
    item.quote = await p.update({
      collection: "service-quotes",
      id: item.quote.id,
      data: {
        title: "Legacy Quote " + i,
        scope: "Legacy scope " + "x".repeat(600),
        lines: [{ label: "Legacy accompaniment", quantity: 1, unitMinor: 10000 }],
      },
    });
  }
  const links: { id: number }[] = [];
  for (const [customer, item] of [
    [a, f],
    [a, g],
    [b, g],
  ] as const)
    links.push(
      await p.create({
        collection: "customer-inquiry-links",
        data: {
          customer: customer.account.id,
          inquiry: item.inquiry.id,
          active: true,
          verifiedBy: admin.id,
          verifiedAt: new Date().toISOString(),
          verificationReason: "Fictional legacy UI evidence",
          dedupe: randomUUID(),
        },
      }),
    );
  const settings = await p.findGlobal({ slug: "customer-settings" });
  const pool = (p.db as unknown as PostgresAdapter).pool;
  try {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    let before = await databaseFingerprints(pool);
    const body = {
      action: "confirm",
      quote: f.quote.id,
      key: randomUUID(),
      expectedCustomerID: a.account.id,
      expectedQuoteUpdatedAt: f.quote.updatedAt,
      confirmationTrack: "legacy",
    };
    const post = (token: string, value: unknown) =>
      fetch(base + "/api/business/customer", {
        method: "POST",
        headers: {
          cookie: "hua-customer=" + token,
          origin: base,
          "content-type": "application/json",
        },
        body: JSON.stringify(value),
      });
    assert.equal((await post(b.token, body)).status, 403);
    const hidden = await post(b.token, { ...body, expectedCustomerID: b.account.id });
    const absent = await post(b.token, {
      ...body,
      quote: 2147483647,
      expectedCustomerID: b.account.id,
    });
    assert.equal(hidden.status, 404);
    assert.equal(absent.status, 404);
    assert.equal(await hidden.text(), await absent.text());
    assert.equal(
      (await post(a.token, { ...body, expectedQuoteUpdatedAt: new Date(0).toISOString() })).status,
      409,
    );
    const { confirmationTrack: omitted, ...five } = body;
    assert.equal(omitted, "legacy");
    assert.equal((await post(a.token, five)).status, 404);
    assert.deepEqual(await databaseFingerprints(pool), before);
    await entryBrowserDriver(async (d) => {
      const { send, evaluate, until, click } = d;
      const headers = (token: string) =>
        send("Network.setExtraHTTPHeaders", { headers: { cookie: "hua-customer=" + token } });
      await send("Emulation.setFocusEmulationEnabled", { enabled: true });
      await headers(a.token);
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(()=>{
        const native=fetch.bind(window), pairs=${JSON.stringify({ [f.quote.id]: f.c.id, [g.quote.id]: g.c.id })};
        window.__logoutPosts=0; window.__missingNext=false; window.__holdParent=false; window.__readHeld=false;
        window.__mode='503'; window.__posts=[]; window.__held=[]; window.__out=false; window.__gets=[]; window.__clicks=[];
        document.addEventListener('click',e=>window.__clicks.push(e.target.textContent),true);
        window.fetch=async(url,init={})=>{
          const u=String(url);
          if(u==='/api/business/customer'&&init.method==='POST'){
            const input=JSON.parse(init.body), raw=sessionStorage.getItem('hua-customer-quote-confirm:v1');
            window.__posts.push({body:init.body,raw});
            const receipt=()=>Response.json({case:pairs[input.quote],quote:input.quote,duplicate:true});
            if(window.__mode==='hold')return new Promise(resolve=>window.__held.push(status=>resolve(status===200?receipt():new Response('{}',{status}))));
            if(window.__mode==='loss')throw Error('MOCK no real commit, lost response');
            return window.__mode==='200'?receipt():new Response('{}',{status:Number(window.__mode)});
          }
          if(u==='/api/customer'&&init.method==='POST'&&JSON.parse(init.body).action==='logout'){
            window.__logoutPosts++; window.__out=true; return Response.json({ok:true});
          }
          if(u.startsWith('/api/customer')&&!init.method&&window.__out)return Response.json({available:true,authenticated:false});
          return native(url,init).then(async r=>{
            window.__gets.push({u,status:r.status});
            if(r.status!==200||!u.startsWith('/api/business/customer')||u.includes('resource='))return r;
            const data=await r.json();
            if(!Array.isArray(data.cases))return Response.json(data);
            if(window.__missingNext&&init.signal){
              window.__missingNext=false;
              data.cases=data.cases.filter(c=>c.id!==${f.c.id});
            }
            if(data.cases[0]?.quotes[0]){
              const q=data.cases[0].quotes[0];
              data.cases[0].quotes.unshift(
                {...q,id:2147483600,status:'superseded',currency:'bad!',title:'Malformed history'},
                {...q,id:2147483601,status:'superseded',totalMinor:q.totalMinor+1,title:'Inconsistent history'},
                {...q,id:2147483602,status:'superseded',totalMinor:0,title:'Free history',lines:[{label:'Free help',quantity:1,unitMinor:0}]});
            }
            if(window.__holdParent&&!init.signal){
              window.__holdParent=false; window.__readHeld=true;
              await new Promise(resolve=>{window.__releaseRead=resolve});
            }
            return Response.json(data);
          });
        };
      })()`,
      });
      const text = async () => String(await evaluate("document.body?.innerText ?? ''"));
      const slot = async () =>
        (await evaluate("sessionStorage.getItem('hua-customer-quote-confirm:v1')")) as
          string | null;
      const posts = async () =>
        (await evaluate("window.__posts")) as { body: string; raw: string }[];
      const form = (n: number) =>
        `[...document.querySelectorAll('article')].find(a=>a.querySelector('h3')?.textContent.includes('Legacy Case ${n}'))?.querySelector('fieldset')`;
      const ready = async (n: number) =>
        until(async () => (await evaluate(`!!(${form(n)})&&!(${form(n)}).disabled`)) === true);
      const start = async (n: number, mode = "503") => {
        await ready(n);
        const count = (await posts()).length;
        await evaluate(
          `window.__mode=${JSON.stringify(mode)};(${form(n)}).querySelector('input').click();(${form(n)}).querySelector('button').click()`,
        );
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
      const success = async () => {
        await evaluate("window.__mode='200'");
        await click("Retry original confirmation");
        await until(
          async () => (await slot()) === null && (await text()).includes("Quote confirmed."),
        );
      };
      await send("Page.navigate", { url: base + "/en/account" });
      await until(async () => (await text()).includes("Legacy Quote 0"));
      assert.equal(await evaluate("document.querySelectorAll('[role=alert]').length"), 2);
      assert.match(await text(), /Free history/);
      assert.match(await text(), /Legacy Quote 1/);
      assert.match(await text(), /Sign out/);
      for (const width of [1440, 390]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: width < 500,
        });
        await ready(0);
        await evaluate(`(${form(0)}).scrollIntoView({behavior:'instant',block:'center'})`);
        assert.equal(
          await evaluate("document.documentElement.scrollWidth<=innerWidth"),
          true,
          "legacy long public text fits viewport",
        );
        assert.equal(
          await evaluate(
            `(()=>{const r=(${form(0)}).getBoundingClientRect();return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight})()`,
          ),
          true,
        );
        mkdirSync(".local/d3b2c", { recursive: true });
        const shot = await send("Page.captureScreenshot", { format: "png" });
        writeFileSync(`.local/d3b2c/legacy-${width}.png`, Buffer.from(shot.data!, "base64"));
      }
      await evaluate(`(${form(0)}).querySelector('input').focus()`);
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: " ",
          code: "Space",
          windowsVirtualKeyCode: 32,
        });
      assert.equal(await evaluate(`(${form(0)}).querySelector('input').checked`), true);
      await until(
        async () => (await evaluate(`!(${form(0)}).querySelector('button').disabled`)) === true,
      );
      await evaluate(`(${form(0)}).querySelector('button').focus()`);
      assert.equal(
        await evaluate(`document.activeElement===(${form(0)}).querySelector('button')`),
        true,
      );
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          text: type === "keyDown" ? "\r" : undefined,
          unmodifiedText: type === "keyDown" ? "\r" : undefined,
          windowsVirtualKeyCode: 13,
        });
      try {
        await until(
          async () =>
            (await evaluate("window.__clicks.includes('Confirm this quote version')")) === true,
        );
        await until(async () => (await posts()).length === 1);
      } catch (e) {
        writeFileSync(
          ".local/d3b2c/keyboard-debug.json",
          JSON.stringify(
            await evaluate(
              [
                "({text:document.body?.innerText,raw:sessionStorage.getItem('hua-customer-quote-confirm:v1'),",
                "gets:window.__gets,clicks:window.__clicks,posts:window.__posts,active:document.activeElement?.outerHTML})",
              ].join(""),
            ),
            null,
            2,
          ),
        );
        throw e;
      }
      await unknown();
      const original = JSON.parse((await slot())!);
      assert.equal(original.track, "legacy");
      assert.equal(JSON.parse(original.body).confirmationTrack, "legacy");
      assert.equal(JSON.parse((await posts())[0].raw).body, (await posts())[0].body);
      await evaluate(
        `(${form(1)}).querySelector('button').dispatchEvent(new MouseEvent('click',{bubbles:true}))`,
      );
      assert.equal((await posts()).length, 1);
      await send("Page.reload");
      await unknown();
      assert.equal(JSON.parse((await slot())!).body, original.body);
      await evaluate("window.__mode='409'");
      await click("Retry original confirmation");
      await unknown();
      assert.doesNotMatch(await text(), /Review updated quote/);
      assert.equal(JSON.parse((await slot())!).key, original.key);
      await success();
      await start(0, "409");
      await until(async () => (await text()).includes("Review updated quote"));
      const conflict = JSON.parse((await slot())!);
      const updated = await p.update({
        collection: "service-quotes",
        id: f.quote.id,
        data: { terms: "Updated legacy terms" },
      });
      before = await databaseFingerprints(pool);
      await click("Review updated quote");
      await ready(0);
      assert.equal(await evaluate(`(${form(0)}).querySelector('input').checked`), false);
      await start(0);
      await unknown();
      const fresh = JSON.parse((await slot())!);
      assert.notEqual(fresh.key, conflict.key);
      assert.equal(JSON.parse(fresh.body).expectedQuoteUpdatedAt, updated.updatedAt);
      await success();
      await start(0, "loss");
      await unknown();
      const lost = JSON.parse((await slot())!);
      await send("Page.reload");
      await unknown();
      assert.equal(JSON.parse((await slot())!).body, lost.body);
      await success();
      for (const status of [403, 200]) {
        await start(0, "hold");
        const index = Number(await evaluate("window.__held.length")) - 1;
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
        await start(1);
        await unknown();
        const current = await slot();
        await evaluate(`window.__held[${index}](${status})`);
        await evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
        assert.equal(await slot(), current);
        assert.ok((await text()).includes(status === 200 ? a.account.email : b.account.email));
        await success();
        await headers(a.token);
        await evaluate(
          "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
        );
        await until(async () => (await text()).includes(a.account.email));
      }
      await start(0);
      await unknown();
      const same = JSON.parse((await slot())!);
      await click("Refresh");
      await unknown();
      assert.equal(JSON.parse((await slot())!).key, same.key);
      await evaluate("window.__missingNext=true;window.__holdParent=true");
      await click("Retry original confirmation");
      await until(async () => (await evaluate("window.__readHeld")) === true);
      const queuedKey = JSON.parse((await slot())!).key;
      await click("Sign out");
      await until(
        async () =>
          (await evaluate(
            "navigator.locks.query().then(q=>q.pending.some(l=>l.mode==='exclusive'))",
          )) === true,
      );
      assert.equal(await evaluate("window.__logoutPosts"), 0);
      assert.equal(JSON.parse((await slot())!).key, queuedKey);
      await evaluate("window.__releaseRead()");
      await until(
        async () =>
          (await evaluate(
            "window.__out&&document.querySelector('button[type=submit]')?.disabled===false",
          )) === true,
      );
      assert.equal(await evaluate("window.__logoutPosts"), 1);
      assert.equal(await slot(), null);
      assert.doesNotMatch(await text(), /Legacy Case|Legacy Quote/);
      await send("Page.navigate", { url: base + "/en/account" });
      await start(0);
      await unknown();
      const inaccessible = JSON.parse((await slot())!);
      assert.deepEqual(await databaseFingerprints(pool), before);
      await p.update({
        collection: "customer-inquiry-links",
        id: links[0].id,
        data: { active: false },
      });
      before = await databaseFingerprints(pool);
      const count = (await posts()).length;
      await click("Retry original confirmation");
      await until(
        async () =>
          !(await text()).includes("Legacy Quote 0") && (await text()).includes("Legacy Quote 1"),
      );
      for (let i = 0; i < 2; i++) {
        await click("Refresh");
        await until(
          async () =>
            (await text()).includes("Recovery unavailable. Contact our team.") &&
            (await text()).includes("Legacy Quote 1"),
        );
        assert.ok((await text()).includes(a.account.email));
        assert.ok((await text()).includes("Sign out"));
        assert.doesNotMatch(await text(), /Legacy Quote 0/);
        assert.equal(JSON.parse((await slot())!).body, inaccessible.body);
        assert.equal((await posts()).length, count);
      }
      await p.create({
        collection: "customer-access-cutovers",
        context: { customerAccessWriteToken },
        data: {
          customer: a.account.id,
          kind: "native",
          baselineDigest: "0".repeat(64),
          revision: 1,
          appliedAt: new Date().toISOString(),
          coverage: [],
          reviewCases: [],
        },
      });
      await businessGrant(p, admin, a.account.id, "service-case", g.c.id);
      await businessGrant(p, admin, a.account.id, "service-case", g.c.id, "confirm-quote");
      before = await databaseFingerprints(pool);
      await click("Refresh");
      await until(
        async () =>
          (await text()).includes("View quotes") &&
          (await text()).includes("Recovery unavailable. Contact our team."),
      );
      assert.equal(JSON.parse((await slot())!).body, inaccessible.body);
      assert.equal((await posts()).length, count);
      assert.deepEqual(await databaseFingerprints(pool), before);
    });
    console.log(
      "PASS D3b2c real legacy reads/reject403/404/409/zero-write; " +
        "MOCK six-field original recovery/409/loss/late403+200 A-B-A/logout; " +
        "same-account404 refresh; own-reader queued logout once; damaged/free history; actual track switch freezes;1440/390/native keys",
    );
  } finally {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: settings.enabled } });
  }
}
