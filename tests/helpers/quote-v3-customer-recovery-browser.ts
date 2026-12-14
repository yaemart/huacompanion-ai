import assert from "node:assert/strict";
import type { QuoteV3CustomerDraft } from "../../src/components/customer/quote-v3/draft";
import { quoteV3CustomerStorageKey as slot } from "../../src/components/customer/quote-v3/draft";
import { quoteConfirmStorageKey as legacySlot } from "../../src/components/customer/quote-confirm-draft";
import { acceptanceBase } from "./customer-acceptance-server";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";

export async function recoverCustomerQuoteInBrowser(
  headers: Record<string, string>,
  draft: QuoteV3CustomerDraft,
  afterFirst?: (() => Promise<() => Promise<void>>) | "session-changed",
) {
  await entryBrowserDriver(async ({ send, evaluate, until }) => {
    await send("Network.setExtraHTTPHeaders", { headers });
    await send("Emulation.setDeviceMetricsOverride", {
      width: draft.track ? 390 : 1440,
      height: 900,
      mobile: false,
      deviceScaleFactor: 1,
    });
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `
      if (location.origin === ${JSON.stringify(acceptanceBase)}) {
        if (!sessionStorage.getItem('fixture-initialised')) {
          sessionStorage.setItem('fixture-initialised','1');
          sessionStorage.setItem(${JSON.stringify(slot)},${JSON.stringify(JSON.stringify(draft))});
        }
        const fetchNative = window.fetch.bind(window);
        window.fetch = async (url,init) => {
          const response = await fetchNative(url,init);
          if(init?.method === 'POST' && String(url).includes('/api/business/customer')) {
            const requests = JSON.parse(sessionStorage.getItem('fixture-receipts') || '[]');
            requests.push({url:String(url),body:init.body,result:await response.clone().json(),status:response.status});
            sessionStorage.setItem('fixture-receipts',JSON.stringify(requests));
            if (${Boolean(afterFirst)} && requests.length===1 && response.ok) throw Error('fixture: response lost after commit');
          }
          return response;
        };
      }`,
    });
    await send("Page.navigate", { url: acceptanceBase + "/en/account" });
    const wait = (expr: string) => until(async () => (await evaluate(expr)) === true);
    const button =
      "[...document.querySelectorAll('button')].find(b=>b.textContent==='Retry original confirmation')";
    const stored = "sessionStorage.getItem(" + JSON.stringify(slot) + ")";
    const records = "JSON.parse(sessionStorage.getItem('fixture-receipts') || '[]')";
    if (afterFirst === "session-changed") {
      await wait(
        "location.origin===" +
          JSON.stringify(acceptanceBase) +
          " && sessionStorage.getItem('fixture-initialised')==='1' && " +
          stored +
          "===null",
      );
      assert.equal(await evaluate("!!(" + button + ")"), false);
      assert.equal(await evaluate(records + ".length"), 0);
      return;
    }
    const retry = async () => {
      await wait("!!(" + button + ") && !(" + button + ").disabled");
      assert.equal(await evaluate("JSON.parse(" + stored + ").body"), draft.body);
      await evaluate("(" + button + ").focus()");
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
          ...(type === "keyDown" && { text: "\r" }),
        });
    };
    await wait("!!(" + button + ") && !(" + button + ").disabled");
    assert.equal(await evaluate(records + ".length"), 0);
    await retry();
    let verify;
    if (afterFirst) {
      await wait(records + ".length === 1 && JSON.parse(" + stored + ")?.state === 'unknown'");
      verify = await afterFirst();
      await send("Page.reload", { ignoreCache: true });
      await retry();
    }
    await wait(stored + "===null");
    const replies = JSON.parse(String(await evaluate("JSON.stringify(" + records + ")")));
    assert.equal(replies.length, afterFirst ? 2 : 1);
    for (const [i, r] of replies.entries()) {
      assert.equal(r.body, draft.body);
      assert.equal(r.url, "/api/business/customer/quote-v3");
      assert.equal(r.status, 200);
      assert.deepEqual(r.result, {
        case: draft.caseID,
        quote: draft.quoteID,
        ...((!afterFirst || i > 0) && { duplicate: true }),
      });
    }
    assert.equal(
      await evaluate("sessionStorage.getItem(" + JSON.stringify(legacySlot) + ")"),
      null,
    );
    await verify?.();
  });
  console.log(
    "PASS B14b customer portal original-key recovery " +
      (afterFirst
        ? afterFirst === "session-changed"
          ? "withdrawn for another session of the same account"
          : "after lost success, reload and restart"
        : "of previously confirmed frozen quote"),
  );
}
