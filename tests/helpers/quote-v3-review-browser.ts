import assert from "node:assert/strict";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { acceptanceBase } from "./customer-acceptance-server";

export async function reviewDraftEntry(
  caseID: number,
  quote: number,
  headers: Record<string, string>,
) {
  await entryBrowserDriver(async ({ send, evaluate, until }) => {
    await send("Network.setExtraHTTPHeaders", { headers });
    await send("Page.navigate", { url: acceptanceBase + "/business-center?id=" + caseID });
    const article = "document.getElementById('quote-" + quote + "')";
    await until(async () => !!(await evaluate("!!" + article)));
    const buttons = String(await evaluate(article + ".innerText"));
    assert.ok(buttons.includes("提交审核"), "the original frozen draft offers employee submission");
    assert.doesNotMatch(buttons, /PRIVATE_PARTY_BASIS|主管审核清单|发出此版本/);
  });
}

type Headers = Record<string, string>;
export async function reviewWorkflow(f: {
  caseID: number;
  quote: number;
  self: boolean;
  operator: Headers;
  manager?: Headers;
  admin: Headers;
  fingerprint: () => Promise<unknown>;
  restart: () => Promise<void>;
}) {
  const { writeFileSync } = await import("node:fs");
  const { staffQuoteSlot } = await import("../../src/components/business/quote-v3/recovery");
  await entryBrowserDriver(async ({ send, evaluate, until }) => {
    const url = acceptanceBase + "/business-center?id=" + f.caseID;
    const article = "document.getElementById('quote-" + f.quote + "')";
    const button = (name: string) =>
      `[...(${article}?.querySelectorAll('button') || [])].find(b=>b.textContent.trim()===${JSON.stringify(name)})`;
    const wait = (expr: string) => until(async () => (await evaluate(expr)) === true);
    const has = (text: string) =>
      article + "?.innerText.includes(" + JSON.stringify(text) + ")===true";
    async function open(headers: Headers, width: number) {
      await send("Network.setExtraHTTPHeaders", { headers });
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        mobile: false,
        deviceScaleFactor: 1,
      });
      await send("Page.navigate", { url });
      await wait("!!" + article);
    }
    await open(f.operator, 390);
    const submit = button("提交审核");
    await wait(submit + "?.disabled===false");
    await evaluate(submit + ".click();" + submit + "?.click()");
    await wait(has("待审核"));
    assert.equal(await evaluate("!!" + button("发出此版本")), false);
    assert.doesNotMatch(
      String(await evaluate(article + ".innerText")),
      /PRIVATE_BASIS|COLLECTION_INTERNAL|核对审核材料/,
    );
    if (f.manager) {
      await open(f.manager, 1440);
      await wait(has("另一位主管"));
      assert.equal(await evaluate("!!" + button("核对审核材料")), false);
    }
    await open(f.admin, f.self ? 390 : 1440);
    const openReview = button("核对审核材料");
    // Hold an actual authorized response until focus and native read have been refreshed.
    await evaluate(`(() => {const native=window.fetch.bind(window);
      window.fetch=async (url,init)=>{const response=await native(url,init);
      if(String(url).includes('resource=review-checklist')&&!window.releaseReview) {
        await new Promise(r=>window.releaseReview=r);
      } return response;};})()`);
    await evaluate(openReview + ".click()");
    await wait("typeof window.releaseReview==='function'");
    await send("Network.setExtraHTTPHeaders", { headers: f.operator });
    await evaluate(
      "window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus'))",
    );
    await wait("document.body.innerText.includes('登录身份已失效')");
    await evaluate("window.releaseReview()");
    assert.doesNotMatch(
      String(await evaluate("document.body.innerText")),
      /PRIVATE_BASIS|COLLECTION_INTERNAL/,
    );
    await open(f.admin, f.self ? 390 : 1440);
    const prior = await f.fingerprint();
    await evaluate(openReview + ".click()");
    await wait(has("COLLECTION_INTERNAL"));
    const contents = String(await evaluate(article + ".innerText"));
    for (const expected of [
      "PRIVATE_BASIS",
      "INTERNAL_SAVE_REASON",
      "BENEFICIARY_BASIS",
      "成本待核对",
    ])
      assert.ok(contents.includes(expected), expected);
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
    const approve = button("批准报价"),
      reject = button("退回报价");
    await wait(approve + "?.disabled===true && " + reject + "?.disabled===true");
    const reason = f.self ? "  PRIVATE_B13I_SELF  " : "PRIVATE_B13I_APPROVAL";
    await evaluate(`(()=>{const e=${article}.querySelector('textarea');
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(e,${JSON.stringify(reason)});
      e.dispatchEvent(new Event('input',{bubbles:true}));})()`);
    const sets = article + ".querySelectorAll('input[data-confirmation]')";
    assert.equal(
      await evaluate(sets + ".length"),
      6,
      "two responsibilities, two price changes, one collection and one unknown cost",
    );
    if (f.self) {
      assert.equal(await evaluate(reject + ".disabled"), true);
      await evaluate(article + ".querySelector('input[name=selfReview]').click()");
      await evaluate(sets + "[0].click()");
      await wait(reject + ".disabled===false && " + approve + ".disabled===true");
    } else {
      assert.equal(
        await evaluate(article + ".querySelector('input[name=selfReview]')===null"),
        true,
      );
      await evaluate("[..." + sets + "].slice(0,-1).forEach(e=>e.click())");
      assert.equal(await evaluate(approve + ".disabled"), true);
      await evaluate("[..." + sets + "].at(-1).click()");
      await wait(approve + ".disabled===false");
    }
    assert.deepEqual(await f.fingerprint(), prior);
    const action = f.self ? reject : approve;
    const checked = "Array.from(" + sets + ", e=>e.checked)";
    const originalChecks = await evaluate(checked);
    await evaluate(`(() => {const native=window.fetch.bind(window); let failed=false;
      window.preflightWrites=0; window.fetch=async (url,init)=>{
        if(String(url)==='/api/business/quotes-v3' && init?.method==='POST') window.preflightWrites++;
        const response=await native(url,init);
        if(String(url).endsWith('/quotes-v3/inspect') && !failed && response.ok) {
          failed=true; return new Response(null,{status:503});
        } return response;};})()`);
    await evaluate(action + ".click()");
    await wait(has("暂时无法提交"));
    assert.equal(await evaluate("window.preflightWrites"), 0);
    assert.equal(
      await evaluate("sessionStorage.getItem(" + JSON.stringify(staffQuoteSlot) + ")"),
      null,
    );
    await evaluate(`(() => {const native=window.fetch.bind(window); window.fetch=async (url,init)=>{
      const response=await native(url,init);
      if(String(url).includes('resource=review-checklist') && !window.resumeChecklist) {
        await new Promise(resolve=>window.resumeChecklist=resolve);
      } return response;};})()`);
    await evaluate(openReview + ".click()");
    await wait("typeof window.resumeChecklist==='function'");
    assert.equal(await evaluate(article + ".querySelector('textarea')===null"), true);
    await evaluate("window.resumeChecklist()");
    await wait(has("COLLECTION_INTERNAL"));
    assert.equal(
      await evaluate(article + ".querySelector('textarea').value"),
      reason,
      "a verified retry restores the original review reason",
    );
    assert.deepEqual(
      await evaluate(checked),
      originalChecks,
      "verified retry restores only the actual checked items",
    );
    await wait(action + ".disabled===false");
    assert.deepEqual(await f.fingerprint(), prior);
    if (!f.self)
      writeFileSync(
        ".local/d4c-drop-response.json",
        JSON.stringify({ path: "/api/business/quotes-v3" }),
        { mode: 0o600 },
      );
    await evaluate(action + ".focus()");
    for (const type of ["keyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", {
        type,
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        ...(type === "keyDown" ? { text: "\r" } : {}),
      });
    if (!f.self) {
      const slot = "sessionStorage.getItem(" + JSON.stringify(staffQuoteSlot) + ")";
      await wait("JSON.parse(" + slot + ")?.state==='unknown'");
      const original = JSON.parse(String(await evaluate(slot)));
      const body = JSON.parse(original.body);
      assert.equal(body.action, "review");
      assert.equal(body.reason, reason);
      assert.equal(body.confirmations.unknownCost.length, 1);
      assert.doesNotMatch(original.body, /PRIVATE_BASIS|definitionDigest|COLLECTION_INTERNAL/);
      const committed = await f.fingerprint();
      await f.restart();
      await send("Page.navigate", { url });
      const panel = "document.querySelector('[aria-label=恢复未决报价]')";
      await wait(panel + "?.querySelector('textarea')?.value===" + JSON.stringify(original.body));
      await evaluate(
        "[..." +
          panel +
          ".querySelectorAll('button')].find(b=>b.textContent==='按原键重试报价').click()",
      );
      await wait(slot + "===null && " + has("已批准"));
      assert.deepEqual(await f.fingerprint(), committed);
    } else {
      await wait(has("已退回"));
      assert.equal(await evaluate("!!" + button("发出此版本")), false);
    }
    assert.doesNotMatch(
      String(await evaluate(article + ".innerText")),
      /PRIVATE_B13I|核对审核材料|批准报价/,
    );
  });
  console.log(
    "PASS B13i " +
      (f.self
        ? "390 explicit admin self-review and partial rejection"
        : "1440 exact approval and original receipt after restart"),
  );
}
