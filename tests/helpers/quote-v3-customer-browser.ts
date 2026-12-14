import assert from "node:assert/strict";
import { acceptanceBase } from "./customer-acceptance-server";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";

export async function customerQuoteBrowser(
  headers: Record<string, string>,
  current: number,
  previous: number,
  legacy: boolean,
) {
  await entryBrowserDriver(async ({ send, evaluate, until }) => {
    const width = legacy ? 390 : 1440;
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 900,
      mobile: false,
      deviceScaleFactor: 1,
    });
    await send("Network.setExtraHTTPHeaders", { headers });
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `window.quoteWrites = 0; const request = window.fetch.bind(window);
        window.fetch = (url, init) => {
          if (init?.method?.toUpperCase() === 'POST' && String(url).includes('/api/business/customer')) window.quoteWrites++;
          return request(url, init);
        };`,
    });
    const url = acceptanceBase + (legacy ? "/ar/account" : "/en/account");
    assert.equal(
      (await fetch(url, { headers })).status,
      200,
      "the customer portal locale is enabled",
    );
    await send("Page.navigate", { url });
    const wait = (expr: string) => until(async () => (await evaluate(expr)) === true);
    async function key(name: string, code: number) {
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: name,
          code: name,
          windowsVirtualKeyCode: code,
          ...(name === "Enter" && type === "keyDown" ? { text: "\r" } : {}),
        });
    }
    async function tabTo(element: string) {
      const limit =
        Number(
          await evaluate(
            "document.querySelectorAll('a,button,input,summary,select,textarea,[tabindex]').length",
          ),
        ) + 2;
      for (let i = 0; i < limit; i++) {
        if (await evaluate("document.activeElement===(" + element + ")")) return;
        await key("Tab", 9);
      }
      assert.fail("keyboard could not reach " + element);
    }
    if (!legacy) {
      const button =
        "[...document.querySelectorAll('button')].find(b=>b.textContent==='View quotes')";
      await wait("!!" + button);
      await tabTo(button);
      await key("Enter", 13);
    }
    const article = "document.getElementById('customer-quote-" + current + "')";
    await wait(
      "!!" +
        article +
        " || document.body?.innerText.includes('Quote amounts could not be verified')",
    );
    assert.equal(
      await evaluate("!!" + article),
      true,
      "customer sees the complete sent format 3 contract",
    );
    const history = "document.getElementById('customer-quote-" + previous + "')";
    assert.ok(String(await evaluate(history + ".innerText")).includes("Superseded"));
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
    assert.equal(await evaluate(article + ".lang"), "en");
    if (legacy)
      assert.ok(String(await evaluate(article + ".innerText")).includes("shown in English"));
    await tabTo(article + ".querySelector('summary')");
    await key("Enter", 13);
    await wait(article + ".querySelector('details').open===true");
    assert.ok(
      String(await evaluate(article + ".innerText")).includes("Hua Companion’s commitments"),
    );
    await evaluate(article + ".querySelectorAll('details')[1].querySelector('summary').click()");
    const visible = String(await evaluate(article + ".innerText"));
    for (const part of [
      "Service provider",
      "Contracting party",
      "Payee",
      "Aftercare",
      "Beneficiary",
      "约定代收",
      "UTC+08:00",
    ])
      assert.ok(visible.includes(part), part);
    for (const original of [
      "Changes require notice.\n  Refunds follow the written schedule.",
      "Provide a handover.\nAnswer follow-up questions.",
      "约定代收\n分两次转付。",
    ])
      assert.ok(
        visible.includes(original),
        "customer sees the original line breaks and indentation: " + original,
      );
    assert.doesNotMatch(
      visible,
      /PRIVATE_PARTY_BASIS|PRIVATE_B13I|COLLECTION_INTERNAL|COST_ONLY_SECRET|costVersion/,
    );
    assert.equal(await evaluate(history + ".querySelectorAll('input,button').length"), 0);
    assert.equal(await evaluate(article + ".querySelector('input')?.checked"), false);
    assert.equal(await evaluate(article + ".querySelector('button')?.disabled"), true);
    assert.equal(await evaluate("window.quoteWrites"), 0);
  });
  console.log(
    "PASS B14a " +
      (legacy ? "390 legacy Arabic portal, English fallback" : "1440 scoped English portal") +
      ", historical and current contracts, keyboard and no confirmation",
  );
}
