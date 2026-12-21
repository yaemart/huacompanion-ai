import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { customerHash } from "../../src/lib/customer";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteConfirmFixture } from "./quote-confirm-fixture";
import { approveSingleUnknownLifecycle } from "./quote-lifecycle-fixture";
import { acceptanceBase } from "./customer-acceptance-server";
import { databaseFingerprints } from "./database-fingerprints";
import { entryBrowserDriver, type EntryBrowser } from "./inquiry-entry-browser-driver";

async function wait(d: EntryBrowser, expression: string) {
  try {
    await d.until(async () => (await d.evaluate(expression)) === true);
  } catch (error) {
    throw Error("Browser did not reach " + expression, { cause: error });
  }
}
const article = (id: number) => "document.getElementById('customer-quote-" + id + "')";
const field = (id: number, selector: string) => article(id) + "?.querySelector('" + selector + "')";
async function enter(d: EntryBrowser, legacy: boolean, holdOffer = false) {
  await d.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await d.send("Emulation.setDeviceMetricsOverride", {
    width: legacy ? 390 : 1440,
    height: 900,
    mobile: false,
    deviceScaleFactor: 1,
  });
  // Pause only delivery of the two actual requests. Every status and body comes from Next.
  await d.send("Page.addScriptToEvaluateOnNewDocument", {
    source: `window.writes = []; const native = window.fetch.bind(window);
    let holdOffer = ${holdOffer};
    window.fetch = async (url, init) => {
      if (holdOffer && init?.headers?.['X-Quote-Confirmation-Session']==='offer') {
        holdOffer = false;
        const response = await native(url, init);
        await new Promise(resolve => window.deliverOffer = resolve);
        window.offerDelivered = true;
        return response;
      }
      if (window.singleRow && String(url).includes('resource=quotes') && init?.headers?.['X-Quote-Confirmation-Session']==='offer') {
        const page = new URL(url, location.href);
        page.searchParams.set('limit', '1');
        return native(page, init);
      }
      if (init?.method !== 'POST' || !String(url).includes('/api/business/customer')) return native(url, init);
      const item = {url, body: JSON.parse(init.body), binding: init.headers['X-Quote-Confirmation-Session']};
      window.writes.push(item);
      if (window.hold) await new Promise(resolve => window.release = resolve);
      const r = await native(url, init);
      item.status = r.status;
      return r;
    };`,
  });
  await d.send("Page.navigate", { url: acceptanceBase + (legacy ? "/ar/account" : "/en/account") });
  if (!legacy) {
    await wait(
      d,
      "[...document.querySelectorAll('button')].some(b=>b.textContent==='View quotes')",
    );
    await d.click("View quotes");
  }
}
async function press(d: EntryBrowser, key: string, code: string, keyCode: number) {
  for (const type of ["keyDown", "keyUp"])
    await d.send("Input.dispatchKeyEvent", {
      type,
      key,
      code,
      windowsVirtualKeyCode: keyCode,
      ...(key === "Enter" && type === "keyDown" && { text: "\r" }),
    });
}
async function agree(d: EntryBrowser, id: number, prior: number) {
  const checkbox = field(id, "input"),
    button = field(id, "button");
  await wait(d, "!!" + checkbox);
  if (await d.evaluate("location.pathname === '/en/account'")) {
    await wait(d, "!!document.querySelector('#orders .customer-quote-toggle[aria-expanded=true]')");
    assert.equal(await d.evaluate("!!document.querySelector('.customer-identity')"), true);
    assert.equal(await d.evaluate("!!" + field(id, ".quote-check strong")), true);
    for (const width of [320, 390, 430, 1440]) {
      await d.send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        mobile: false,
        deviceScaleFactor: 1,
      });
      assert.equal(await d.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
      assert.equal(await d.evaluate(checkbox + ".checked"), false);
      assert.equal(await d.evaluate(button + ".disabled"), true);
    }
  }
  assert.equal(await d.evaluate(checkbox + ".checked"), false);
  assert.equal(await d.evaluate(button + ".disabled"), true);
  await d.evaluate(field(id, "summary") + ".click()");
  await d.evaluate(checkbox + ".focus()");
  await press(d, " ", "Space", 32);
  await wait(d, checkbox + ".checked && !" + button + ".disabled");
  await press(d, "Tab", "Tab", 9);
  assert.equal(await d.evaluate("document.activeElement === " + button), true);
  assert.equal(await d.evaluate("window.writes.length"), prior);
  assert.equal(await d.evaluate("sessionStorage.getItem('hua-customer-quote-confirm:v2')"), null);
}
async function submit(d: EntryBrowser, index: number) {
  await press(d, "Enter", "Enter", 13);
  await wait(d, "window.writes.length === " + (index + 1));
}
type Result = {
  url: string;
  body: Record<string, unknown> & { key: string };
  binding: string;
  status: number;
};
async function outcome(d: EntryBrowser, index: number, expected: Record<string, unknown>) {
  await wait(d, "!!window.writes[" + index + "]?.status");
  const result = (await d.evaluate("window.writes[" + index + "]")) as Result;
  assert.equal(result.url, "/api/business/customer/quote-v3");
  assert.match(result.binding, /^[0-9a-f]{64}$/);
  assert.match(result.body.key, /^[0-9a-f-]{36}$/);
  assert.deepEqual(result.body, { ...expected, key: result.body.key });
  return result;
}
export async function firstCustomerQuoteBrowser(p: Payload, db: pg.Client) {
  for (const legacy of [false, true]) {
    const f = await quoteConfirmFixture(p, legacy);
    const caseID = f.x.saved.case;
    const read = () => p.findByID({ collection: "service-cases", id: caseID, depth: 0 });
    await entryBrowserDriver(async (first) => {
      const second = legacy ? undefined : await first.openPeer!();
      await first.send("Network.setCookie", {
        name: "hua-customer",
        value: f.customer.token,
        url: acceptanceBase,
        httpOnly: true,
      });
      await enter(first, legacy);
      await agree(first, f.body.quote, 0);
      let expected: Record<string, unknown> = f.body;
      let quoteID = f.body.quote;
      if (second) {
        const intent = structuredClone(f.x.f.intent);
        intent.expectedCaseRevision = (await read()).revision;
        intent.operationKey = randomUUID();
        intent.quote.title = "Revised customer contract";
        intent.quote.terms = "Revised refund terms require new agreement.";
        const revised = await approveSingleUnknownLifecycle(p, f.x.f, intent);
        await quoteV3Action(p, f.x.f.actor, await revised.send());
        const stable = await databaseFingerprints(db);
        await submit(first, 0);
        assert.equal((await outcome(first, 0, f.body)).status, 409);
        assert.deepEqual(await databaseFingerprints(db), stable);
        await wait(first, "document.body.innerText.includes('Review updated quote')");
        // A one-row native page puts the replacement on page two.
        await first.evaluate("window.singleRow = true");
        await first.click("Review updated quote");
        quoteID = revised.quote.id;
        await wait(first, "!!" + field(quoteID, "input"));
        assert.equal(
          await first.evaluate(
            article(quoteID) + ".innerText.includes('Revised refund terms require new agreement.')",
          ),
          true,
        );
        assert.equal(await first.evaluate("!!" + field(f.body.quote, "button")), false);
        expected = {
          ...f.body,
          quote: quoteID,
          expectedQuoteUpdatedAt: (await revised.row())!.updatedAt,
          expectedQuoteFingerprint: revised.quote.contractFingerprint,
        };
        await enter(second, false);
        for (const [d, count] of [
          [first, 1],
          [second, 0],
        ] as const) {
          await agree(d, quoteID, count);
          await d.evaluate("window.hold = true");
        }
        assert.deepEqual(await databaseFingerprints(db), stable);
      }
      const revision = (await read()).revision;
      const tabs = second ? [first, second] : [first];
      const index = (d: EntryBrowser) => (second && d === first ? 1 : 0);
      await Promise.all(tabs.map((d) => submit(d, index(d))));
      if (second) await Promise.all(tabs.map((d) => d.evaluate("window.release()")));
      const results = await Promise.all(tabs.map((d) => outcome(d, index(d), expected)));
      assert.deepEqual(results.map((r) => r.status).sort(), second ? [200, 409] : [200]);
      assert.equal(new Set(results.map((r) => r.body.key)).size, tabs.length);
      const winner = results.find((r) => r.status === 200)!;
      const after = await read();
      assert.equal(after.acceptedQuote, quoteID);
      assert.equal(after.revision, revision + 1);
      assert.equal(
        (
          await db.query(
            "SELECT id FROM service_events WHERE action='confirm' AND service_case_id=$1",
            [caseID],
          )
        ).rowCount,
        1,
      );
      assert.deepEqual(
        (
          await db.query(
            "SELECT operation_key FROM service_quote_v3_receipts WHERE quote_id=$1 AND record->>'action'='confirm'",
            [quoteID],
          )
        ).rows,
        [{ operation_key: winner.body.key }],
      );
      if (second) {
        const loser = tabs[results.findIndex((r) => r.status === 409)];
        await wait(loser, "document.body.innerText.includes('Review updated quote')");
        await loser.click("Review updated quote");
        await wait(loser, article(quoteID) + "?.innerText.includes('Confirmed on') === true");
        assert.equal(await loser.evaluate("!!" + field(quoteID, "input")), false);
      }
    });
    console.log(
      legacy
        ? "PASS B14c 390 legacy keyboard agreement, eight-field native confirmation and one matching receipt"
        : "PASS B14c first agreement, native 409 with zero writes, reread revised terms and fresh consent; two browser tabs, distinct keys, 200/409, one case revision/event/winning receipt",
    );
  }
}

export async function customerOfferRaces(p: Payload, db: pg.Client) {
  const f = await quoteConfirmFixture(p);
  await entryBrowserDriver(async (first) => {
    const second = await first.openPeer!();
    await first.send("Network.setCookie", {
      name: "hua-customer",
      value: f.customer.token,
      url: acceptanceBase,
      httpOnly: true,
    });
    await enter(first, false, true);
    await wait(first, "typeof window.deliverOffer === 'function'");
    await enter(second, false);
    await wait(second, "!!" + field(f.body.quote, "input"));
    await second.click("Sign out");
    await wait(
      first,
      "!document.body.innerText.includes(" + JSON.stringify(f.customer.account.email) + ")",
    );
    // Verify using a real one-time challenge for another customer in the shared Cookie jar.
    const token = randomBytes(32).toString("hex"),
      handle = randomBytes(32).toString("hex");
    const email = randomUUID() + "@example.invalid";
    await p.create({
      collection: "customer-challenges",
      data: {
        email,
        handle,
        tokenHash: customerHash(token),
        expiresAt: new Date(Date.now() + 60000).toISOString(),
        attempts: 0,
      },
    });
    assert.equal(
      await second.evaluate(
        "fetch('/api/customer', {method:'POST',headers:{'Content-Type':'application/json'},body:" +
          JSON.stringify(JSON.stringify({ action: "verify", handle, token })) +
          "}).then(r=>r.status)",
      ),
      200,
    );
    await first.evaluate("window.dispatchEvent(new Event('focus'))");
    await wait(first, "document.body.innerText.includes(" + JSON.stringify(email) + ")");
    const stable = await databaseFingerprints(db);
    await first.evaluate("window.deliverOffer()");
    await wait(first, "window.offerDelivered === true");
    assert.equal(await first.evaluate("!!" + article(f.body.quote)), false);
    assert.equal(await first.evaluate("window.writes.length"), 0);
    assert.deepEqual(await databaseFingerprints(db), stable);
  });
  console.log(
    "PASS B14c delayed native offer discarded after peer logout and new native Cookie; no old contract or confirmation writes",
  );

  const live = await quoteConfirmFixture(p);
  await entryBrowserDriver(async (d) => {
    await d.send("Network.setCookie", {
      name: "hua-customer",
      value: live.customer.token,
      url: acceptanceBase,
      httpOnly: true,
    });
    await enter(d, false);
    await agree(d, live.body.quote, 0);
    await providerCapabilityCommand(p, live.x.manager, {
      action: "pause",
      operationKey: randomUUID(),
      expectedActorID: live.x.f.manager.id,
      teamID: live.x.f.team.id,
      expectedRevision: live.x.f.capability.revision,
      id: live.x.f.capability.id,
      reason: "B14c original execution capability no longer available",
    });
    const stable = await databaseFingerprints(db);
    await submit(d, 0);
    assert.equal((await outcome(d, 0, live.body)).status, 409);
    await wait(d, "document.body.innerText.includes('Review updated quote')");
    await d.click("Review updated quote");
    await wait(d, "!!" + article(live.body.quote));
    assert.equal(
      await d.evaluate("!!" + field(live.body.quote, "input")),
      false,
      "a suspended original capability must not offer fresh consent to the unchanged quote",
    );
    assert.match(
      String(await d.evaluate(article(live.body.quote) + ".innerText")),
      /contact our team/i,
    );
    assert.equal(await d.evaluate("window.writes.length"), 1);
    assert.deepEqual(await databaseFingerprints(db), stable);
  });
  console.log(
    "PASS B14c original capability paused, native 409; same sent version remains readable and cannot request fresh agreement",
  );
}
