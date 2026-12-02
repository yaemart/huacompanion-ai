import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
export async function quoteReadHTTP(p: Payload, admin: Staff, base: string) {
  const a = await businessCustomer(p),
    b = await businessCustomer(p);
  const f = await businessCase(p, admin, 26),
    g = await businessCase(p, admin),
    hidden = await businessCase(p, admin);
  for (const q of f.quotes)
    await p.update({
      collection: "service-quotes",
      id: q.id,
      data: { lines: [{ label: "Public fee", quantity: 1, unitMinor: 10000 }] },
    });
  const view = await businessGrant(p, admin, a.account.id, "service-case", f.c.id);
  await businessGrant(p, admin, a.account.id, "service-case", g.c.id);
  await businessGrant(p, admin, a.account.id, "service-case", g.c.id, "confirm-quote");
  await p.update({
    collection: "service-cases",
    id: f.c.id,
    data: {
      title: "Read Case A",
      resourceConfirmed: true,
      publicArrangement: "Confirmed appointment",
      scheduledAt: "2026-12-10T04:00:00Z",
    },
  });
  await p.update({ collection: "service-cases", id: g.c.id, data: { title: "Read Case B" } });
  await p.update({
    collection: "service-quotes",
    id: g.quote.id,
    data: {
      title: "Read Quote B",
      lines: [{ label: "Public fee B", quantity: 1, unitMinor: 10000 }],
    },
  });
  await p.update({
    collection: "service-quotes",
    id: f.quotes[0].id,
    data: {
      title: "Read Quote A " + "x".repeat(187),
      scope: "Public detailed scope " + "x".repeat(250),
      lineFormat: 2,
      totalMinor: 12550,
      lines: [
        {
          label: "Public item",
          quantity: 2,
          unitMinor: 6275,
          lineId: "line-a",
          mode: "referral",
          serviceName: "Fictional Driver",
          contractName: "Fictional Agency",
          payeeName: "Fictional Payee",
          collectionNotice: "Public collection disclosure",
          collection: { note: "SECRET COLLECTION", reason: "other" },
          providerId: 999,
          partyDifferenceReason: "SECRET REASON",
        },
      ],
    },
  });
  for (let i = 0; i < 26; i++)
    await p.create({
      collection: "workflow-customer-notifications",
      data: {
        key: randomUUID(),
        customer: a.account.id,
        inquiry: f.inquiry.id,
        serviceCase: f.c.id,
        type: "quote-sent",
        title: "SECRET NOTICE TITLE",
      },
    });
  await p.create({
    collection: "workflow-customer-notifications",
    data: {
      key: randomUUID(),
      customer: a.account.id,
      inquiry: hidden.inquiry.id,
      serviceCase: hidden.c.id,
      type: "quote-sent",
      title: "SECRET HIDDEN NOTICE",
    },
  });
  const original = await p.findGlobal({ slug: "customer-settings" });
  const pool = (p.db as unknown as PostgresAdapter).pool;
  try {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    const before = await databaseFingerprints(pool),
      h = { cookie: "hua-customer=" + a.token };
    const quoteURL =
      "/api/business/customer?resource=quotes&caseID=" +
      f.c.id +
      "&expectedCustomerID=" +
      a.account.id;
    const r = await fetch(base + quoteURL, { headers: h });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get("cache-control"), "no-store");
    const data = await r.json();
    assert.equal(data.totalDocs, 26);
    assert.equal(data.docs[0].totalMinor, 12550);
    assert.doesNotMatch(
      JSON.stringify(data),
      /internalCost|SECRET|providerId|partyDifferenceReason/,
    );
    assert.equal(
      (await fetch(base + quoteURL, { headers: { cookie: "hua-customer=" + b.token } })).status,
      403,
    );
    assert.equal(
      (
        await fetch(base + quoteURL.replace("caseID=" + f.c.id, "caseID=" + hidden.c.id), {
          headers: h,
        })
      ).status,
      404,
    );
    const notice = await fetch(
      base + "/api/customer?resource=notifications&expectedCustomerID=" + a.account.id,
      { headers: h },
    );
    assert.equal(notice.status, 200);
    assert.equal((await notice.json()).totalDocs, 26);
    await entryBrowserDriver(async ({ send, evaluate, until }) => {
      await send("Network.setExtraHTTPHeaders", { headers: h });
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(()=>{const native=fetch.bind(window);
        window.__quoteMode='native';window.__heldQuotes=[];window.__quoteReads=[];
        window.__releaseQuote=(i,status)=>window.__heldQuotes[i](status);
        window.fetch=async(...args)=>{const u=String(args[0]);const r=await native(...args);
          if(!u.includes('resource=quotes'))return r;
          window.__quoteReads.push({url:u,status:r.status});
          if(window.__quoteMode==='hold')return new Promise(resolve=>window.__heldQuotes.push(status=>resolve(status===401?new Response('{}',{status:401}):r)));
          if(window.__quoteMode==='503')return new Response('{}',{status:503});return r;};})()`,
      });
      const text = async () => String(await evaluate("document.body?.innerText||''"));
      const choose = async (name: string) => {
        await until(
          async () =>
            (await evaluate(
              `(()=>{const a=[...document.querySelectorAll('article')].find(a=>a.querySelector('h3')?.textContent.includes(${JSON.stringify(name)}));
              return !!a?.querySelector('button')&&!a.querySelector('button').disabled;})()`,
            )) === true,
        );
        await evaluate(
          `(()=>{const a=[...document.querySelectorAll('article')].find(a=>a.querySelector('h3')?.textContent.includes(${JSON.stringify(name)}));a.querySelector('button').click();})()`,
        );
      };
      const next = async (label: string) => {
        await until(
          async () =>
            (await evaluate(
              `(()=>{const s=[...document.querySelectorAll('section')].find(s=>s.getAttribute('aria-label')===${JSON.stringify(label)});
              return !!s?.querySelectorAll('button')[1]&&!s.querySelectorAll('button')[1].disabled;})()`,
            )) === true,
        );
        await evaluate(
          `(()=>{const s=[...document.querySelectorAll('section')].find(s=>s.getAttribute('aria-label')===${JSON.stringify(label)});s.querySelectorAll('button')[1].focus();})()`,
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
      };
      await send("Page.navigate", { url: base + "/en/account" });
      await until(
        async () =>
          (await text()).includes("Read Case A") &&
          (await text()).includes("A new quote is available"),
      );
      assert.doesNotMatch(await text(), /SECRET|Private inquiry name/);
      await choose("Read Case A");
      await until(async () => (await text()).includes("Read Quote A"));
      for (const value of [
        "Public detailed scope",
        "Public terms",
        "125.50",
        "Fictional Driver",
        "Fictional Agency",
        "Fictional Payee",
        "Public collection disclosure",
        "UTC+08:00",
      ])
        assert.ok((await text()).includes(value), value);
      assert.equal(await evaluate("document.querySelectorAll('input,form').length"), 0);
      assert.equal(
        await evaluate(
          "[...document.querySelectorAll('button')].some(b=>/Confirm this quote|Mark as read/.test(b.textContent))",
        ),
        false,
      );
      const quoteLabel = "Services and quotes · Read Case A · #" + f.c.id;
      await next(quoteLabel);
      await until(async () => (await text()).includes("Public quote 25"));
      assert.equal(
        await evaluate(
          "[...document.querySelectorAll('section')].find(s=>s.getAttribute('aria-label')==='Notifications').querySelectorAll('button')[0].disabled",
        ),
        true,
      );
      await next("Notifications");
      await until(
        async () =>
          (await evaluate(
            "[...document.querySelectorAll('section')].find(s=>s.getAttribute('aria-label')==='Notifications').innerText.includes('2 · 26')",
          )) === true,
      );
      assert.ok((await text()).includes("Public quote 25"));
      await choose("Read Case B");
      await until(async () => (await text()).includes("Read Quote B"));
      assert.doesNotMatch(await text(), /Read Quote A|Public quote 25/);
      await choose("Read Case A");
      await until(async () => (await text()).includes("Read Quote A"));
      assert.doesNotMatch(await text(), /Read Quote B|Public quote 25/);
      for (const width of [1440, 390]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: false,
        });
        assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
        await evaluate(
          "[...document.querySelectorAll('section')].find(s=>s.getAttribute('aria-label')===" +
            JSON.stringify(quoteLabel) +
            ").scrollIntoView({block:'start'})",
        );
        mkdirSync(".local/d3b2a", { recursive: true });
        const shot = await send("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: false,
        });
        writeFileSync(`.local/d3b2a/quote-${width}.png`, Buffer.from(shot.data!, "base64"));
      }
      for (const status of [200, 401]) {
        await evaluate("window.__quoteMode='hold'");
        await choose("Read Case B");
        await until(async () => (await evaluate("window.__heldQuotes.length")) === 1);
        await evaluate("window.__quoteMode='native'");
        await choose("Read Case A");
        await until(async () => (await text()).includes("Read Quote A"));
        await evaluate(`window.__releaseQuote(0,${status});window.__heldQuotes=[]`);
        await evaluate("new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))");
        assert.ok((await text()).includes("Read Quote A"));
        assert.doesNotMatch(await text(), /Read Quote B/);
      }
      await evaluate("window.__quoteMode='503'");
      await choose("Read Case B");
      await until(async () => (await text()).includes("Unable to load"));
      assert.ok((await text()).includes("Read Case A"));
      assert.doesNotMatch(await text(), /Read Quote A|Read Quote B/);
      await evaluate("window.__quoteMode='native'");
      await choose("Read Case A");
      await until(async () => (await text()).includes("Read Quote A"));
      // Account switch must clear all public quote and notification text, including late responses.
      await send("Network.setExtraHTTPHeaders", { headers: { cookie: "hua-customer=" + b.token } });
      await evaluate(
        "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
      );
      await until(async () => (await text()).includes(b.account.email));
      assert.doesNotMatch(
        await text(),
        /Read Quote|Read Case|A new quote is available|Fictional Driver/,
      );
      await send("Network.setExtraHTTPHeaders", { headers: h });
      await evaluate(
        "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
      );
      await until(async () => (await text()).includes("Read Case A"));
      await choose("Read Case A");
      await until(async () => (await text()).includes("Read Quote A"));
      assert.deepEqual(await databaseFingerprints(pool), before);
      // Explicit trusted fixture revocation is outside the zero-write observation interval.
      await p.update({
        collection: "customer-grant-sources",
        id: view.source.id,
        context: { customerAccessWriteToken },
        data: {
          revokedAt: new Date().toISOString(),
          revokedBy: admin.id,
          revocationReason: "Fictional portal view revoked",
        },
      });
      const revoked = await databaseFingerprints(pool);
      await choose("Read Case B");
      await until(async () => (await text()).includes("Read Quote B"));
      await choose("Read Case A");
      await until(async () => !(await text()).includes(a.account.email));
      assert.doesNotMatch(
        await text(),
        /Read Quote|Read Case|Fictional Driver|A new quote is available/,
      );
      assert.equal(
        await evaluate(
          `window.__quoteReads.some(r=>r.url.includes('caseID=${f.c.id}&')&&r.status===404)`,
        ),
        true,
      );
      assert.deepEqual(await databaseFingerprints(pool), revoked);
    });
    console.log(
      "PASS D3b2a real quote/notice pagination, amounts/parties, target A-B-A, late200/401, 503, native view revocation404, account isolation, responsive keyboard and zero extra writes",
    );
  } finally {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: original.enabled } });
  }
}
