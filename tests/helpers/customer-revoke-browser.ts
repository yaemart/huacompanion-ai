import assert from "node:assert/strict";
import { waitUnknownRecovery } from "./browser-readiness";
import { mkdirSync, writeFileSync } from "node:fs";
import { accessRecoveryKey } from "../../src/components/customer/access-recovery";
import type { grantBrowser } from "./customer-independent-grant-browser";
export async function revokeBrowser(d: Parameters<typeof grantBrowser>[0]) {
  const { send, evaluate, click, until } = d;
  const key = JSON.stringify(accessRecoveryKey);
  const record = async () =>
    JSON.parse(String(await evaluate("sessionStorage.getItem(" + key + ")")));
  const field = (label: string) =>
    "document.querySelector('[aria-label=" + JSON.stringify(label) + "]')";
  const value = (label: string) => evaluate(field(label) + ".value");
  const impact = () => evaluate(field("撤销影响") + ".innerText");
  async function select(label: string, value: string) {
    await evaluate(
      "(()=>{const e=" +
        field(label) +
        ";e.value=" +
        JSON.stringify(value) +
        ";e.dispatchEvent(new Event('change',{bubbles:true}));})()",
    );
  }
  async function fill(action = "revoke-source", capability = "view") {
    await select("撤销方式", action);
    await select("撤销能力", capability);
    if (action === "revoke-source") {
      assert.equal(await evaluate(field("撤销来源") + ".options.length"), 2);
      await select("撤销来源", String(await evaluate(field("撤销来源") + ".options[1].value")));
    }
    await evaluate(field("撤销原因") + ".focus()");
    await send("Input.insertText", { text: "Fictional explicit scoped revocation" });
    await until(
      async () => (await evaluate("!!document.querySelector('[aria-label=撤销影响]')")) === true,
    );
    assert.equal(
      await evaluate("document.querySelector('input[name=revokeAcknowledged]').checked"),
      false,
    );
  }
  async function acknowledge() {
    await evaluate("document.querySelector('input[name=revokeAcknowledged]').click()");
    await until(
      async () =>
        (await evaluate(
          "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='提交撤销'&&!b.disabled)",
        )) === true,
    );
  }
  let script: string | undefined;
  async function setup(mode: string, multi = false) {
    await evaluate(
      "sessionStorage.removeItem(" + key + ");sessionStorage.removeItem('__mock_revoke_committed')",
    );
    const registered = (await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(()=>{
      const native=fetch.bind(window), stored=JSON.parse(sessionStorage.getItem('__mock_revoke_committed')||"null");
      window.__rMode=MODE;window.__rPosts=[];window.__rStatuses=[];window.__rReads=[];window.__rResult=stored;
      function accept(body,input) {
        if(window.__rResult?.body===body)return {...window.__rResult.receipt,replayed:true};
        const counts=window.__rBasis.activeSources,slot=input.capability==="view"?"view":"confirm";
        const removed={view:0,confirm:0};removed[slot]=input.action==="revoke-source"?1:counts[slot];
        if(slot==="view"&&removed.view===counts.view)removed.confirm=counts.confirm;
        const revisions={...input.expected};revisions[slot]++;
        if(slot==="view"&&removed.confirm)revisions.confirm++;
        const receipt={customerID:input.customerID,target:input.target,revisions,
          changedCount:removed.view+removed.confirm,replayed:false};
        window.__rResult={body,input,receipt,activeSources:{view:counts.view-removed.view,confirm:counts.confirm-removed.confirm}};
        sessionStorage.setItem('__mock_revoke_committed',JSON.stringify(window.__rResult));return receipt;
      }
      window.fetch=async(...args)=>{
        const url=String(args[0]),init=args[1]||{},input=init.method==="POST"&&typeof init.body==="string"?JSON.parse(init.body):null;
        if(url==="/api/customer/access"&&["revoke-source","revoke-capability"].includes(input?.action)){
          window.__rPosts.push(init.body);
          if(window.__rMode==="conflict")return new Response("{}",{status:409});
          if(window.__rMode==="bad200")return new Response(JSON.stringify({customerID:input.customerID,target:input.target,revisions:{view:26,confirm:1},changedCount:1,replayed:false}),{status:200});
          if(window.__rMode==="404")return {status:404,json:()=>new Promise(()=>{})};
          if(window.__rMode==="loss"){accept(init.body,input);throw Error("MOCK committed revoke response loss");}
          if(window.__rMode==="success")return new Response(JSON.stringify(accept(init.body,input)),{status:200});
          const r=await native(...args);window.__rStatuses.push(r.status);
          if(window.__rHoldJSON)return {status:r.status,ok:r.ok,json:async()=>{
            await new Promise(resolve=>window.__releaseRevokeJSON=resolve);return r.json();}};
          return r;
        }
        const r=await native(...args);
        if(url.startsWith("/api/customer/access?")&&new URL(url,location.origin).searchParams.get("resource")==="grants"&&r.ok){
          const data=await r.json();window.__rReads.push(url);const saved=window.__rResult;
          if(saved){
            data.revisions=saved.receipt.revisions;data.activeSources=saved.activeSources;
            data.capabilities={view:saved.activeSources.view>0,confirm:saved.activeSources.view>0&&saved.activeSources.confirm>0};
            data.docs=data.docs.map(s=>({...s,revision:data.revisions[s.capability==="view"?"view":"confirm"],
              revokedAt:s.revokedAt||((saved.input.action==="revoke-capability"&&s.capability===saved.input.capability)||s.sourceID===saved.input.sourceID||
              (!saved.activeSources.view&&s.capability==="confirm-quote")?"2026-12-01T00:00:00Z":null)}));
          }
          if(window.__rChange){data.revisions={view:3,confirm:1};data.activeSources={view:1,confirm:1};
            data.docs=data.docs.map(s=>({...s,revision:s.capability==="view"?3:1}));}
          window.__rBasis=data;return new Response(JSON.stringify(data),{status:r.status,headers:r.headers});
        }
        return r;
      };
    })()`.replace("MODE", JSON.stringify(mode)),
    })) as { identifier: string };
    script = registered.identifier;
    await d.fresh();
    await d.verifyAccount(
      multi ? d.fixture.revocation!.email : d.email,
      multi ? "共 27 条来源" : "共 26 条来源",
    );
    assert.equal(await evaluate("!!document.querySelector('[aria-label=撤销授权]')"), true);
    assert.equal(await value("撤销方式"), "");
    assert.equal(await value("撤销能力"), "");
    assert.equal(
      await evaluate("document.querySelector('input[name=revokeAcknowledged]').checked"),
      false,
    );
  }
  async function verify(name: string, run: () => Promise<void>) {
    await d.verify("D3a2e " + name, async () => {
      try {
        await run();
        await d.fixture.unchanged();
      } finally {
        await evaluate(
          "sessionStorage.removeItem(" +
            key +
            ");sessionStorage.removeItem('__mock_revoke_committed')",
        );
        if (script) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
        script = undefined;
        await d.fresh();
      }
    });
  }
  await d.fixture.checkpoint();
  await verify(
    "real503 explicit last-view cascade saves exact body; native Enter and responsive widths",
    async () => {
      await setup("real");
      await evaluate("window.__rHoldJSON=true");
      await fill();
      assert.match(String(await impact()), /查看来源 1 条、报价确认来源 1 条/);
      assert.match(String(await impact()), /最后的查看来源/);
      await acknowledge();
      for (const width of [1440, 390]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: width === 390,
        });
        await evaluate(field("撤销授权") + ".scrollIntoView({block:'start',behavior:'instant'})");
        assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
        const png = (await send("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: false,
        })) as { data: string };
        mkdirSync(".local/crm-d1d-revocation-controls", { recursive: true });
        writeFileSync(
          ".local/crm-d1d-revocation-controls/" + width + ".png",
          Buffer.from(png.data, "base64"),
        );
      }
      await evaluate(
        "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='提交撤销').focus()",
      );
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          text: type === "keyDown" ? "\r" : undefined,
          windowsVirtualKeyCode: 13,
        });
      await until(async () => (await evaluate("window.__rStatuses.includes(503)")) === true);
      await until(
        async () => (await evaluate("typeof window.__releaseRevokeJSON==='function'")) === true,
      );
      const pending = await record();
      assert.equal(
        pending.state,
        "pending",
        "503 headers alone cannot settle the original request",
      );
      await evaluate("window.__rHoldJSON=false;window.__releaseRevokeJSON()");
      await waitUnknownRecovery({ until, record });
      const draft = await record(),
        body = JSON.parse(draft.body);
      assert.equal(draft.body, pending.body);
      assert.equal(draft.operationKey, pending.operationKey);
      assert.equal(body.action, "revoke-source");
      assert.equal(body.capability, "view");
      assert.equal(body.expectedActorID, d.fixture.staffID);
      assert.equal(body.customerID, d.fixture.customerID);
      assert.deepEqual(body.target, { kind: "service-case", id: d.caseID });
      assert.deepEqual(body.expected, { view: 25, confirm: 1 });
      assert.equal("origin" in body, false);
      assert.equal("evidence" in body, false);
      assert.equal(draft.state, "unknown");
      assert.deepEqual(await evaluate("window.__rPosts"), [draft.body]);
      assert.deepEqual(await evaluate("window.__rStatuses"), [503]);
      const oldDocument = await evaluate("performance.timeOrigin");
      assert.ok(typeof oldDocument === "number" && Number.isFinite(oldDocument));
      const replayDocumentReady = () =>
        evaluate(
          "performance.timeOrigin!==" +
            JSON.stringify(oldDocument) +
            "&&!!document.querySelector('textarea[aria-label=原授权请求]')" +
            "&&window.__rPosts.length===0&&window.__rStatuses.length===0" +
            "&&Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='按原请求重试'&&!b.disabled&&!b.closest('[inert]'))",
        );
      await until(
        async () =>
          (await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')")) === true,
      );
      assert.equal(
        await replayDocumentReady(),
        false,
        "old document cannot prove reload readiness",
      );
      await send("Page.reload", { ignoreCache: true });
      await until(async () => (await replayDocumentReady()) === true);
      assert.equal((await record()).body, draft.body);
      assert.equal((await record()).operationKey, draft.operationKey);
      assert.equal(await evaluate("document.querySelector('.support-grid>section').inert"), true);
      await evaluate("window.__rHoldJSON=true");
      await click("按原请求重试");
      await until(async () => (await evaluate("window.__rStatuses.includes(503)")) === true);
      await until(
        async () => (await evaluate("typeof window.__releaseRevokeJSON==='function'")) === true,
      );
      const retry = await record();
      assert.equal(retry.state, "pending");
      assert.equal(retry.body, draft.body);
      assert.equal(retry.operationKey, draft.operationKey);
      assert.deepEqual(await evaluate("window.__rPosts"), [draft.body]);
      await evaluate("window.__rHoldJSON=false;window.__releaseRevokeJSON()");
      await waitUnknownRecovery({ until, record });
      assert.equal((await record()).operationKey, draft.operationKey);
      assert.deepEqual(await evaluate("window.__rPosts"), [draft.body]);
    },
  );
  await verify(
    "MOCK partial source success retains off-page view and confirm; reloads authoritative basis",
    async () => {
      await setup("success", true);
      await fill();
      assert.match(String(await impact()), /查看来源 1 条、报价确认来源 0 条/);
      assert.match(String(await impact()), /其他来源仍支持外部访问/);
      await acknowledge();
      await click("提交撤销");
      await until(async () => (await record()) === null && (await value("撤销方式")) === "");
      await until(
        async () =>
          (await evaluate("window.__rReads.length>=2&&window.__rBasis.revisions.view===3")) ===
          true,
      );
      const body = JSON.parse(String(await evaluate("window.__rPosts[0]")));
      assert.equal(body.sourceID, d.fixture.revocation!.sourceID);
      assert.deepEqual(body.expected, { view: 2, confirm: 1 });
      await fill("revoke-capability");
      await acknowledge();
      assert.match(String(await impact()), /查看来源 1 条、报价确认来源 1 条/);
      await evaluate("window.__rMode='conflict'");
      await click("提交撤销");
      await until(async () => (await record())?.state === "editing");
      assert.deepEqual(JSON.parse((await record()).body).expected, { view: 3, confirm: 1 });
    },
  );
  await verify(
    "review1 MOCK contradictory200 survives reload and exact original-key replay",
    async () => {
      await setup("bad200");
      await fill();
      await acknowledge();
      await click("提交撤销");
      await until(async () => (await record())?.state === "unknown");
      const saved = await record();
      assert.deepEqual(saved.expectedReceipt, {
        changedCount: 2,
        revisions: { view: 26, confirm: 2 },
      });
      await send("Page.reload", { ignoreCache: true });
      await until(
        async () =>
          (await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')")) === true,
      );
      assert.equal((await record()).body, saved.body);
      await evaluate("window.__rMode='success'");
      await click("按原请求重试");
      await until(async () => (await record()) === null);
      assert.deepEqual(await evaluate("window.__rPosts"), [saved.body]);
    },
  );
  await verify("review2 selection or reason A-B-A never restores old acknowledgement", async () => {
    for (const change of ["capability", "action", "source", "reason"]) {
      await setup("real");
      await fill();
      await acknowledge();
      if (change === "capability") {
        await select("撤销能力", "confirm-quote");
        await select("撤销能力", "view");
        await select("撤销来源", String(await evaluate(field("撤销来源") + ".options[1].value")));
      }
      if (change === "action") {
        await select("撤销方式", "revoke-capability");
        await select("撤销方式", "revoke-source");
        await select("撤销来源", String(await evaluate(field("撤销来源") + ".options[1].value")));
      }
      if (change === "source") {
        const id = String(await value("撤销来源"));
        await select("撤销来源", "");
        await select("撤销来源", id);
      }
      if (change === "reason") {
        await evaluate(field("撤销原因") + ".focus()");
        await send("Input.insertText", { text: "x" });
        await send("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "Backspace",
          code: "Backspace",
          windowsVirtualKeyCode: 8,
        });
        await send("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: "Backspace",
          code: "Backspace",
          windowsVirtualKeyCode: 8,
        });
      }
      assert.equal(
        await evaluate("document.querySelector('input[name=revokeAcknowledged]').checked"),
        false,
      );
      await evaluate(
        field("撤销授权") + ".dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))",
      );
      assert.equal(await evaluate("window.__rPosts.length"), 0);
      if (script) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
      script = undefined;
    }
  });
  await verify("MOCK known409 keeps reason and exact retry clears matching fields", async () => {
    await setup("conflict");
    await fill("revoke-capability", "confirm-quote");
    await acknowledge();
    assert.match(String(await impact()), /查看来源 0 条、报价确认来源 1 条/);
    const reason = await value("撤销原因");
    await click("提交撤销");
    await until(async () => (await record())?.state === "editing");
    assert.equal(await value("撤销原因"), reason);
    const body = (await record()).body;
    await evaluate("window.__rMode='success'");
    await click("按原请求重试");
    await until(async () => (await record()) === null && (await value("撤销原因")) === "");
    assert.deepEqual(await evaluate("window.__rPosts"), [body, body]);
  });
  await verify(
    "MOCK committed cascade response loss reloads newer basis and replays original key/body",
    async () => {
      await setup("loss");
      await fill();
      await acknowledge();
      await click("提交撤销");
      await until(async () => (await record())?.state === "unknown");
      const body = (await record()).body;
      await send("Page.reload", { ignoreCache: true });
      await until(
        async () =>
          (await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')")) === true,
      );
      assert.equal((await record()).body, body);
      assert.deepEqual(await evaluate("window.__rBasis.revisions"), { view: 26, confirm: 2 });
      await evaluate("window.__rMode='success'");
      await click("按原请求重试");
      await until(async () => (await record()) === null);
      assert.deepEqual(await evaluate("window.__rPosts"), [body]);
    },
  );
  await verify(
    "MOCK basis change invalidates impact acknowledgement and guards synthetic submit",
    async () => {
      await setup("real", true);
      await fill();
      await acknowledge();
      await evaluate("window.__rChange=true");
      await click("重新核对授权");
      await until(async () => (await evaluate("window.__rBasis.revisions.view===3")) === true);
      await until(
        async () =>
          (await evaluate("document.querySelector('input[name=revokeAcknowledged]').checked")) ===
          false,
      );
      assert.match(String(await impact()), /查看来源 1 条、报价确认来源 1 条/);
      await evaluate(
        field("撤销授权") + ".dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))",
      );
      assert.equal(await evaluate("window.__rPosts.length"), 0);
    },
  );
  await verify("MOCK later unsent reason survives original replay success", async () => {
    await setup("conflict");
    await fill();
    await acknowledge();
    await click("提交撤销");
    await until(async () => (await record())?.state === "editing");
    await evaluate(field("撤销原因") + ".focus()");
    await send("Input.insertText", { text: " Fictional unsent amendment" });
    const edited = await value("撤销原因");
    await evaluate("window.__rMode='success'");
    await click("按原请求重试");
    await until(async () => (await record()) === null);
    assert.equal(await value("撤销原因"), edited);
  });
  await verify(
    "MOCK404 stalled JSON withdraws revocation reason while retaining original recovery",
    async () => {
      await setup("404");
      await fill();
      await acknowledge();
      await click("提交撤销");
      await until(
        async () => (await evaluate("!!document.querySelector('[aria-label=撤销授权]')")) === false,
      );
      assert.equal(
        await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')"),
        false,
      );
      assert.equal(
        JSON.parse((await record()).body).reason,
        "Fictional explicit scoped revocation",
      );
    },
  );
  await verify("actual switched employee revoke403 clears pending command and parent", async () => {
    await setup("real");
    await fill();
    await acknowledge();
    await send("Network.setExtraHTTPHeaders", { headers: d.otherHeaders });
    await click("提交撤销");
    await until(
      async () => (await evaluate("document.body.innerText.includes('登录身份已失效')")) === true,
    );
    assert.equal(await record(), null);
    assert.equal(await evaluate("!!document.querySelector('.support-grid')"), false);
  });
}
