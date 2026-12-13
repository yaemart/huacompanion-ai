import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { accessRecoveryKey } from "../../src/components/customer/access-recovery";
import { beginAccessDraft, settleAccessDraft } from "../../src/components/customer/access-draft";
import { entryBrowserDriver, type EntryBrowser } from "./inquiry-entry-browser-driver";
import { acceptanceBase } from "./customer-acceptance-server";
import { staffQuoteSlot } from "../../src/components/business/quote-v3/recovery";

const original = "document.querySelector('section[aria-label=\"恢复未决报价\"] textarea')";
const stageControl = "document.querySelector('select[aria-label=\"目标阶段\"]')";
const slot = JSON.stringify(staffQuoteSlot);

async function navigate(b: EntryBrowser, caseID: number, width: number) {
  await b.send("Emulation.setDeviceMetricsOverride", {
    width,
    height: 900,
    mobile: false,
    deviceScaleFactor: 1,
  });
  await b.send("Page.navigate", { url: acceptanceBase + "/business-center?id=" + caseID });
  await b.until(
    async () =>
      (await b.evaluate("document.readyState==='complete' && !!document.querySelector('main')")) ===
      true,
  );
}

export async function checkClosedQuotePanel(caseID: number, headers: Record<string, string>) {
  await entryBrowserDriver(async (b) => {
    await b.send("Network.setExtraHTTPHeaders", { headers });
    await navigate(b, caseID, 390);
    await b.evaluate("sessionStorage.setItem(" + slot + ",'invalid quote record')");
    await navigate(b, caseID, 390);
    await b.until(
      async () =>
        (await b.evaluate(
          "!!" +
            stageControl +
            " && !" +
            stageControl +
            ".matches(':disabled') && !" +
            stageControl +
            ".closest('[inert]')",
        )) === true,
    );
    assert.equal(
      await b.evaluate("document.querySelector('[aria-label=恢复未决报价]') === null"),
      true,
    );
    assert.equal(await b.evaluate("sessionStorage.getItem(" + slot + ")"), "invalid quote record");
  });
}

async function verifyDeskLifetime(
  b: EntryBrowser,
  caseID: number,
  otherCaseID: number,
  body: string,
  raw: string,
  replacement: string,
  originalAuth: Record<string, string>,
  otherAuth: Record<string, string>,
) {
  async function selectCase(id: number) {
    const button =
      "[...document.querySelectorAll('aside li button')].find(x=>x.textContent.trim().startsWith(" +
      JSON.stringify("#" + id + " ") +
      "))";
    await b.evaluate(button + ".click()");
    await b.until(
      async () =>
        (await b.evaluate(
          "new URL(location.href).searchParams.get('id')===" +
            JSON.stringify(String(id)) +
            " && !!" +
            stageControl,
        )) === true,
    );
    await b.evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))");
  }
  await b.evaluate(
    "sessionStorage.removeItem(" +
      slot +
      ");window.dispatchEvent(new StorageEvent('storage',{key:" +
      slot +
      ",storageArea:sessionStorage}))",
  );
  await b.until(async () => (await b.evaluate(original + "===null")) === true);
  await selectCase(otherCaseID);
  assert.equal(await b.evaluate(stageControl + ".matches(':disabled')"), false);
  await selectCase(caseID);
  const originalStillLocked = await b.evaluate(stageControl + ".matches(':disabled')");
  await selectCase(otherCaseID);
  await b.evaluate("sessionStorage.setItem(" + slot + "," + JSON.stringify(replacement) + ")");
  await selectCase(caseID);
  assert.equal(
    await b.evaluate(stageControl + ".matches(':disabled') && " + original + "===null"),
    true,
  );
  await b.evaluate(
    "sessionStorage.setItem(" +
      slot +
      "," +
      JSON.stringify(raw) +
      ");window.dispatchEvent(new Event('focus'))",
  );
  await b.until(async () => (await b.evaluate(original + "?.value")) === body);
  await navigate(b, caseID, 390);
  await b.until(async () => (await b.evaluate(original + "?.value")) === body);
  await b.evaluate(`(()=>{
    const request=window.fetch;
    window.fetch=async(url,init)=>{
      const r=await request(url,init);
      if(String(url).includes('resource=quote-scope'))window.b13cScopeStatus=r.status;
      if(String(url).endsWith('/quotes-v3/inspect') && !window.b13cHold) {
        window.b13cSignal=init.signal;
        await new Promise(resolve=>{window.b13cHold=resolve});
      }
      return r;
    };
    window.dispatchEvent(new Event('focus'));
  })()`);
  await b.until(async () => (await b.evaluate("typeof window.b13cHold")) === "function");
  const readSurvived = await b.evaluate(
    "window.dispatchEvent(new StorageEvent('storage',{key:null,storageArea:localStorage}));!window.b13cSignal.aborted",
  );
  await b.evaluate("window.b13cHold()");
  await b.until(async () => (await b.evaluate(original + "?.value")) === body);
  await b.send("Network.setExtraHTTPHeaders", { headers: otherAuth });
  await b.evaluate(
    "window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
  );
  await b.until(async () => (await b.evaluate("window.b13cScopeStatus")) === 403);
  await b.evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))");
  const oldCaseWithdrawn = await b.evaluate(
    stageControl + "===null && document.body.innerText.includes('登录身份已失效')",
  );
  assert.equal(await b.evaluate("sessionStorage.getItem(" + slot + ")"), raw);
  await b.send("Network.setExtraHTTPHeaders", { headers: originalAuth });
  await navigate(b, caseID, 390);
  await b.until(async () => (await b.evaluate(original + "?.value")) === body);
  assert.deepEqual(
    { originalStillLocked, readSurvived, oldCaseWithdrawn },
    { originalStillLocked: true, readSurvived: true, oldCaseWithdrawn: true },
    "B13c retained case through sidebar navigation, ignored unrelated storage and withdrew denied legacy actor",
  );
  console.log(
    "PASS B13c sidebar A-B-A retains missing intent, unrelated storage preserves current verification, native actor denial withdraws legacy case",
  );
}

async function signedSlot(b: EntryBrowser, body: string, teamID: number) {
  const proof = await b.evaluate(
    "window.inspectIntent(" +
      JSON.stringify(body) +
      "," +
      teamID +
      ",new AbortController().signal)",
  );
  return JSON.stringify({
    ...(proof as object),
    protocol: "quote-v3",
    body,
    attempt: 1,
    state: "unknown",
  });
}

export async function checkTransferredQuoteScope(
  b: EntryBrowser,
  body: string,
  teamID: number,
  move: (away: boolean) => Promise<void>,
) {
  const raw = await signedSlot(b, body, teamID);
  await b.evaluate(
    "sessionStorage.setItem(" +
      slot +
      "," +
      JSON.stringify(raw) +
      ");window.dispatchEvent(new Event('focus'))",
  );
  await b.until(async () => (await b.evaluate(original + "?.value")) === body);
  await b.evaluate(`(()=>{
    const request=window.fetch;
    window.fetch=async(url,init)=>{
      const r=await request(url,init);
      if(String(url).includes('resource=quote-scope'))window.b13cScopeStatus=r.status;
      return r;
    };
  })()`);
  await move(true);
  try {
    await b.evaluate("window.dispatchEvent(new Event('focus'))");
    await b.until(async () => (await b.evaluate("window.b13cScopeStatus")) === 404);
    await b.until(
      async () =>
        (await b.evaluate(
          stageControl + "===null && document.body.innerText.includes('当前目标不可用')",
        )) === true,
    );
    assert.equal(await b.evaluate("sessionStorage.getItem(" + slot + ")"), raw);
    console.log(
      "PASS B13c native 404 after transfer withdraws selected legacy case and retains original record",
    );
  } finally {
    await move(false);
    await b.evaluate("sessionStorage.removeItem(" + slot + ")");
  }
}

export async function checkLegacyQuoteFence(
  b: EntryBrowser,
  body: string,
  teamID: number,
  otherCaseID: number,
  originalAuth: Record<string, string>,
  otherAuth: Record<string, string>,
) {
  const intent = JSON.parse(body);
  const raw = await signedSlot(b, body, teamID);
  const replacement = await signedSlot(
    b,
    JSON.stringify({ ...intent, operationKey: randomUUID() }),
    teamID,
  );
  await navigate(b, intent.caseID, 1440);
  await b.until(
    async () =>
      (await b.evaluate(
        "!!" +
          stageControl +
          " && !" +
          stageControl +
          ".matches(':disabled') && !" +
          stageControl +
          ".closest('[inert]')",
      )) === true,
  );
  await b.evaluate(`(()=>{
    const input=document.querySelector('select[aria-label="目标阶段"]').closest('fieldset').querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,'Current case stage');
    input.dispatchEvent(new Event('input',{bubbles:true}));
  })()`);
  const changeStage =
    "[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='更新阶段')";
  await b.until(async () => (await b.evaluate(changeStage + ".disabled")) === false);
  await b.evaluate(`(()=>{
    window.legacyPosts=0;
    const request=window.fetch;
    window.fetch=(url,init)=>{
      if(String(url)==='/api/business' && init?.method==='POST') window.legacyPosts++;
      return request(url,init);
    };
    sessionStorage.setItem(${slot},${JSON.stringify(raw)});
    ${changeStage}.click();
  })()`);
  await b.until(async () => (await b.evaluate(original + "?.value")) === body);
  assert.equal(await b.evaluate("window.legacyPosts"), 0);
  console.log(
    "PASS B13c existing legacy button rechecks the same-case slot before issuing its POST",
  );
  for (const width of [1440, 390]) {
    await navigate(b, intent.caseID, width);
    await b.until(async () => (await b.evaluate(stageControl + " !== null")) === true);
    await b
      .until(async () => (await b.evaluate(original + "?.value")) === body)
      .catch(() => {
        throw Error("B13c: the selected legacy case must show its authorized original quote body");
      });
    assert.equal(
      await b.evaluate("Boolean(" + stageControl + ".closest('[inert],fieldset:disabled'))"),
      true,
    );
    assert.equal(await b.evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
  }
  await navigate(b, otherCaseID, 390);
  await b.until(
    async () =>
      (await b.evaluate(
        "!!" + stageControl + " && !" + stageControl + ".closest('[inert],fieldset:disabled')",
      )) === true,
  );
  assert.equal(await b.evaluate(original + "?.value || null"), null);
  assert.equal(await b.evaluate("sessionStorage.getItem(" + slot + ")"), raw);
  await navigate(b, intent.caseID, 390);
  await b.until(async () => (await b.evaluate(original + "?.value")) === body);
  await b.evaluate("window.dispatchEvent(new Event('blur'))");
  await b.until(async () => (await b.evaluate(original + "===null")) === true);
  await b.evaluate("window.dispatchEvent(new Event('focus'))");
  await b.until(async () => (await b.evaluate(original + "?.value")) === body);
  assert.equal(await b.evaluate("sessionStorage.getItem(" + slot + ")"), raw);
  await verifyDeskLifetime(
    b,
    intent.caseID,
    otherCaseID,
    body,
    raw,
    replacement,
    originalAuth,
    otherAuth,
  );
  await b.evaluate("sessionStorage.setItem(" + slot + ",'invalid quote record')");
  await navigate(b, intent.caseID, 390);
  await b.until(
    async () =>
      (await b.evaluate(
        "!!document.querySelector('[aria-label=恢复未决报价]') && !!" + stageControl,
      )) === true,
  );
  assert.equal(await b.evaluate(stageControl + ".matches(':disabled')"), true);
  assert.equal(await b.evaluate(original + " === null"), true);
  assert.equal(await b.evaluate("sessionStorage.getItem(" + slot + ")"), "invalid quote record");
  // Retire the seeded test fixture only; the following test starts with an unused key.
  await b.evaluate("sessionStorage.removeItem(" + slot + ")");
  await navigate(b, intent.caseID, 390);
  await b.until(
    async () =>
      (await b.evaluate(
        "!!" +
          stageControl +
          " && !" +
          stageControl +
          ".matches(':disabled') && !" +
          stageControl +
          ".closest('[inert]')",
      )) === true,
  );
  await b.evaluate(`(()=>{
    const get=Storage.prototype.getItem;
    Storage.prototype.getItem=function(key){if(key===${slot})throw Error('Temporary storage unavailability');return get.call(this,key)};
    window.restoreQuoteStorage=()=>{Storage.prototype.getItem=get};
    window.dispatchEvent(new Event('focus'));
  })()`);
  await b.until(async () => (await b.evaluate(stageControl + ".matches(':disabled')")) === true);
  await b.evaluate("window.restoreQuoteStorage()");
  await b.click("重新核验原报价");
  await b
    .until(async () => (await b.evaluate(stageControl + ".matches(':disabled')")) === false)
    .catch(() => {
      throw Error(
        "B13c verified empty slot after a temporary read error should release the legacy desk",
      );
    });
  console.log("PASS B13c temporary storage refusal freezes writes until a confirmed empty reread");
  console.log(
    "PASS B13c real 1440/390 legacy desk freezes same-case writes, parks another case and hides original on blur",
  );
}

export async function replayInQuotePanel(
  b: EntryBrowser,
  body: string,
  raw: string,
  customerID: number,
) {
  await b.until(async () => (await b.evaluate(original + "?.value")) === body);
  assert.equal(await b.evaluate("sessionStorage.getItem(" + slot + ")"), raw);
  const { caseID, expectedActorID: staffID } = JSON.parse(body);
  const target = { kind: "service-case" as const, id: caseID };
  const grant = beginAccessDraft(
    staffID,
    customerID,
    target,
    {
      action: "grant",
      expectedActorID: staffID,
      customerID,
      target,
      capability: "view",
      expected: { view: 100000, confirm: 100000 },
      origin: { kind: "independent" },
      reason: "Original grant fixture",
      evidence: "Isolated permission test",
    },
    randomUUID(),
  );
  const grantSlot = JSON.stringify(accessRecoveryKey);
  await b.evaluate(
    "sessionStorage.setItem(" + grantSlot + "," + JSON.stringify(JSON.stringify(grant)) + ")",
  );
  await navigate(b, caseID, 390);
  await b.until(async () => (await b.evaluate(original + "?.value")) === body);
  const quoteButton =
    "[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='按原键重试报价')";
  const grantButton =
    "[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='按原请求重试')";
  await b.until(
    async () =>
      (await b.evaluate("Boolean(" + grantButton + " && !" + grantButton + ".disabled)")) === true,
  );
  assert.equal(await b.evaluate(quoteButton + ".disabled"), true);
  await b.click("按原请求重试");
  await b.until(
    async () => (await b.evaluate("document.body.innerText.includes('操作未获确认')")) === true,
  );
  assert.equal(
    await b.evaluate("JSON.parse(sessionStorage.getItem(" + grantSlot + ")).state"),
    "unknown",
  );
  assert.equal(await b.evaluate(quoteButton + ".disabled"), true);
  assert.equal(await b.evaluate("sessionStorage.getItem(" + slot + ")"), raw);
  // Separate fixture: an intact editable draft left by a known first 409.
  const editing = JSON.stringify(settleAccessDraft(grant, 409, false));
  await b.evaluate("sessionStorage.setItem(" + grantSlot + "," + JSON.stringify(editing) + ")");
  await navigate(b, caseID, 390);
  await b.until(
    async () =>
      (await b.evaluate(original + "?.value")) === body &&
      (await b.evaluate(quoteButton + "?.disabled")) === false,
  );
  await b.evaluate(`(() => {
    const nativeFetch=window.fetch;
    window.fetch=async (url,init)=>{
      const r=await nativeFetch(url,init);
      if (String(url)==='/api/business/quotes-v3' && init?.method==='POST') {
        const result=await r.clone().json();
        window.dispatchEvent(new StorageEvent('storage',{key:null,storageArea:localStorage}));
        sessionStorage.setItem('test-b13c-reply',JSON.stringify({body:init.body,result,aborted:init.signal.aborted}));
      }
      return r;
    };
    const button=[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='按原键重试报价');
    button.focus();
  })()`);
  assert.equal(await b.evaluate("document.activeElement.textContent"), "按原键重试报价");
  for (const type of ["keyDown", "keyUp"])
    await b.send("Input.dispatchKeyEvent", {
      type,
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      ...(type === "keyDown" ? { text: "\r" } : {}),
    });
  await b
    .until(async () => (await b.evaluate("sessionStorage.getItem(" + slot + ")")) === null)
    .catch(() => {
      throw Error("B13c verified editable grant must permit original quote replay");
    });
  assert.equal(await b.evaluate("sessionStorage.getItem(" + grantSlot + ")"), editing);
  await b.evaluate("sessionStorage.removeItem(" + grantSlot + ")");
  console.log(
    "PASS B13c unresolved grant keeps precedence; verified editable grant permits quote replay with its own bytes preserved",
  );
  const reply = JSON.parse(String(await b.evaluate("sessionStorage.getItem('test-b13c-reply')")));
  assert.equal(reply.body, body);
  assert.equal(reply.result.duplicate, true);
  assert.equal(reply.aborted, false);
  console.log(
    "PASS B13c mounted recovery button replays original bytes and key by keyboard after real committed response loss and server restart",
  );
  return reply.result;
}
