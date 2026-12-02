import { waitUnknownRecovery } from "./browser-readiness";
import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { accessRecoveryKey } from "../../src/components/customer/access-recovery";
import type { RecoveryBrowserFixture } from "./customer-access-recovery-browser";
export async function grantBrowser(d: {
  fixture: RecoveryBrowserFixture;
  email: string;
  caseID: number;
  otherHeaders: Record<string, string>;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  evaluate: (source: string) => Promise<unknown>;
  click: (label: string) => Promise<unknown>;
  until: (check: () => Promise<boolean>) => Promise<void>;
  fresh: () => Promise<void>;
  verifyAccount: (email: string, marker: string) => Promise<void>;
  verify: (name: string, fn: () => Promise<void>) => Promise<void>;
}) {
  const { evaluate, send, click, until } = d;
  const key = JSON.stringify(accessRecoveryKey);
  const record = async () =>
    JSON.parse(String(await evaluate("sessionStorage.getItem(" + key + ")")));
  const value = (name: string) =>
    evaluate("document.querySelector('[aria-label=" + JSON.stringify(name) + "]').value");
  async function fill(capability = "view") {
    await evaluate(
      "(()=>{const s=document.querySelector('[aria-label=本次授予能力]');s.value=" +
        JSON.stringify(capability) +
        ";s.dispatchEvent(new Event('change',{bubbles:true}));})()",
    );
    for (const [label, text] of [
      ["独立授权原因", "Fictional explicit independent grant"],
      ["授权核验摘要", "Fictional representative authority verified"],
    ]) {
      await evaluate(
        "document.querySelector('[aria-label=" + JSON.stringify(label) + "]').focus()",
      );
      await send("Input.insertText", { text });
    }
    await evaluate("document.querySelector('input[name=independent]').click()");
    if (capability === "confirm-quote") {
      assert.equal(
        await evaluate(
          "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='提交独立授权').disabled",
        ),
        true,
      );
      await evaluate("document.querySelector('input[name=representative]').click()");
    }
    await until(
      async () =>
        (await evaluate(
          "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='提交独立授权'&&!b.disabled)",
        )) === true,
    );
  }
  let script: string | undefined;
  async function setup(mode: string, successAccount = false) {
    await evaluate("sessionStorage.removeItem(" + key + ")");
    const registered = (await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(()=>{
   const native=window.fetch.bind(window);
   window.__grantMode=${JSON.stringify(mode)};window.__grantPosts=[];window.__grantStatuses=[];
   window.__grantScopeReads=[];window.__grantUpdated=null;
   window.fetch=async(...args)=>{
    const url=String(args[0]),init=args[1]||{},input=init.method==="POST"&&typeof init.body==="string"?JSON.parse(init.body):null;
    if(url==="/api/customer/access"&&input?.action==="grant"){
     window.__grantPosts.push(init.body);
     const receipt={customerID:input.customerID,target:input.target,revisions:{...input.expected},
      changedCount:1,replayed:false};
     receipt.revisions[input.capability==="view"?"view":"confirm"]++;
     if(window.__grantMode==="success"){window.__grantUpdated=receipt;return new Response(JSON.stringify(receipt),{status:200});}
     if(window.__grantMode==="post404")return {status:404,json:()=>new Promise(()=>{})};
     if(window.__grantMode==="conflict")return new Response("{}",{status:409});
     if(window.__grantMode==="loss")throw Error("MOCK grant response loss");
     if(window.__grantMode==="hold")return new Promise(resolve=>{
      window.__releaseGrant=()=>resolve(new Response(JSON.stringify(receipt),{status:200}));
     });
     const response=await native(...args);window.__grantStatuses.push(response.status);
     if(window.__grantHoldJSON)return {status:response.status,ok:response.ok,json:async()=>{
      await new Promise(resolve=>window.__releaseGrantJSON=resolve);return response.json();}};
     return response;
    }
    if(url.startsWith("/api/customer/access?")&&new URL(url,location.origin).searchParams.get("resource")==="grants"){
     window.__grantScopeReads.push(url);
     if(window.__grantMode==="read404")return {status:404,ok:false,json:()=>new Promise(()=>{})};
     const response=await native(...args);
     if(window.__grantUpdated&&url.includes("page=")){
      const data=await response.json();
      data.revisions=window.__grantUpdated.revisions;data.capabilities={view:true,confirm:true};
      if(window.__grantHoldBasis)await new Promise(resolve=>{window.__releaseGrantBasis=resolve});
      return new Response(JSON.stringify(data),{status:response.status});
     }
     return response;
    }
    return native(...args);
   };
  })()`,
    })) as { identifier: string };
    script = registered.identifier;
    await d.fresh();
    await d.verifyAccount(
      successAccount ? d.fixture.grantSuccess!.email : d.email,
      successAccount ? "共 1 条来源" : "共 26 条来源",
    );
    assert.equal(await evaluate("!!document.querySelector('[aria-label=独立授权]')"), true);
    assert.equal(await value("本次授予能力"), "");
    assert.equal(
      await evaluate("document.querySelectorAll('[aria-label=独立授权] input:checked').length"),
      0,
    );
  }
  async function verify(name: string, run: () => Promise<void>) {
    await d.verify("D3a2d " + name, async () => {
      try {
        await run();
        await d.fixture.unchanged();
      } finally {
        await evaluate("sessionStorage.removeItem(" + key + ")");
        if (script) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
        script = undefined;
        await d.fresh();
      }
    });
  }
  await d.fixture.checkpoint();
  await verify(
    "real503 saves exact explicit body; reload and duplicate retry preserve key",
    async () => {
      await setup("real");
      await evaluate("window.__grantHoldJSON=true");
      await fill();
      for (const width of [1440, 390]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: width === 390,
        });
        await evaluate(
          "document.querySelector('[aria-label=独立授权]').scrollIntoView({block:'start',behavior:'instant'})",
        );
        assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
        const png = (await send("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: false,
        })) as { data: string };
        mkdirSync(".local/crm-d1d-explicit-grants", { recursive: true });
        writeFileSync(
          ".local/crm-d1d-explicit-grants/" + width + ".png",
          Buffer.from(png.data, "base64"),
        );
      }
      await evaluate(
        "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='提交独立授权').focus()",
      );
      assert.equal(await evaluate("document.activeElement.textContent.trim()"), "提交独立授权");
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          text: type === "keyDown" ? "\r" : undefined,
          windowsVirtualKeyCode: 13,
        });
      await until(async () => (await evaluate("window.__grantStatuses.includes(503)")) === true);
      await until(
        async () => (await evaluate("typeof window.__releaseGrantJSON==='function'")) === true,
      );
      assert.equal(
        (await record()).state,
        "pending",
        "503 headers alone cannot settle the recovery record",
      );
      await evaluate("window.__grantHoldJSON=false;window.__releaseGrantJSON()");
      await waitUnknownRecovery({ until, record });
      const draft = await record(),
        body = draft.body,
        input = JSON.parse(body);
      assert.equal(input.expectedActorID, d.fixture.staffID);
      assert.equal(input.customerID, d.fixture.customerID);
      assert.deepEqual(input.expected, { view: 25, confirm: 1 });
      assert.deepEqual(input.origin, { kind: "independent" });
      assert.equal(input.capability, "view");
      assert.equal(draft.state, "unknown");
      await send("Page.reload", { ignoreCache: true });
      await until(
        async () =>
          (await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')")) === true,
      );
      assert.equal((await record()).body, body);
      assert.equal(await evaluate("document.querySelector('.support-grid>section').inert"), true);
      await click("按原请求重试");
      await click("按原请求重试");
      await until(async () => (await evaluate("window.__grantStatuses.includes(503)")) === true);
      await waitUnknownRecovery({ until, record });
      assert.deepEqual(await evaluate("window.__grantPosts"), [body]);
    },
  );
  await verify(
    "MOCK explicit confirmation success clears only submitted input and reloads basis",
    async () => {
      await setup("success", true);
      await evaluate("window.__grantHoldBasis=true");
      await fill("confirm-quote");
      await click("提交独立授权");
      await until(async () => (await record()) === null && (await value("本次授予能力")) === "");
      const body = JSON.parse(String(await evaluate("window.__grantPosts[0]")));
      assert.equal(body.capability, "confirm-quote");
      assert.equal("representative" in body, false);
      assert.equal(await value("授权核验摘要"), "");
      await until(
        async () => (await evaluate("typeof window.__releaseGrantBasis==='function'")) === true,
      );
      const reads = (await evaluate("window.__grantScopeReads")) as string[];
      assert.equal(reads.length, 2);
      const query = new URL(reads[1], "http://localhost").searchParams;
      assert.equal(query.get("customerID"), String(d.fixture.grantSuccess!.customerID));
      assert.equal(query.get("expectedActorID"), String(d.fixture.staffID));
      assert.equal(query.get("targetID"), String(d.caseID));
      assert.deepEqual(body.expected, { view: 1, confirm: 0 });
      await evaluate("window.__grantHoldBasis=false;window.__releaseGrantBasis()");
      await until(
        async () =>
          (await evaluate(
            "document.querySelector('[aria-label=业务授权来源]').getAttribute('aria-busy')",
          )) === "false",
      );
      assert.equal(
        await evaluate("!!document.querySelector('[aria-label=独立授权] [role=alert]')"),
        false,
      );
      await fill("confirm-quote");
      await evaluate("window.__grantMode='conflict'");
      await click("提交独立授权");
      await until(async () => (await record())?.state === "editing");
      assert.deepEqual(JSON.parse((await record()).body).expected, { view: 1, confirm: 1 });
    },
  );
  await verify(
    "MOCK409 retains input and original retry success clears matching fields",
    async () => {
      await setup("conflict", true);
      await fill("confirm-quote");
      const evidence = await value("授权核验摘要");
      await click("提交独立授权");
      await until(async () => (await record())?.state === "editing");
      assert.equal(await value("授权核验摘要"), evidence);
      const body = (await record()).body;
      await evaluate("window.__grantMode='success'");
      await click("按原请求重试");
      await until(async () => (await record()) === null && (await value("授权核验摘要")) === "");
      assert.deepEqual(await evaluate("window.__grantPosts"), [body, body]);
    },
  );
  await verify("MOCK lost new grant response reloads and replays exact body", async () => {
    await setup("loss", true);
    await fill("confirm-quote");
    await click("提交独立授权");
    await until(async () => (await record())?.state === "unknown");
    const body = (await record()).body;
    await send("Page.reload", { ignoreCache: true });
    await until(
      async () =>
        (await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')")) === true,
    );
    assert.equal((await record()).body, body);
    await evaluate("window.__grantMode='success'");
    await click("按原请求重试");
    await until(async () => (await record()) === null);
    assert.deepEqual(await evaluate("window.__grantPosts"), [body]);
  });
  await verify("MOCK recovered old body preserves edited unsent input", async () => {
    await setup("conflict", true);
    await fill("confirm-quote");
    await click("提交独立授权");
    await until(async () => (await record())?.state === "editing");
    await evaluate("document.querySelector('[aria-label=授权核验摘要]').focus()");
    await send("Input.insertText", { text: " Fictional later unsent evidence" });
    const edited = await value("授权核验摘要");
    await evaluate("window.__grantMode='success'");
    await click("按原请求重试");
    await until(async () => (await record()) === null);
    assert.equal(await value("授权核验摘要"), edited);
  });
  for (const mode of ["read404", "post404"]) {
    await verify("MOCK " + mode + " headers withdraw form and historical evidence", async () => {
      await setup("real");
      await fill();
      assert.equal(await value("授权核验摘要"), "Fictional representative authority verified");
      assert.equal(
        await evaluate(
          "document.querySelector('[aria-label=业务授权来源]').innerText.includes('Fictional representative verification')",
        ),
        true,
      );
      await evaluate("window.__grantMode=" + JSON.stringify(mode));
      await click(mode === "read404" ? "重新核对授权" : "提交独立授权");
      await until(
        async () => (await evaluate("!!document.querySelector('[aria-label=独立授权]')")) === false,
      );
      assert.equal(await evaluate("!!document.querySelector('[aria-label=业务授权来源]')"), false);
      assert.equal(
        await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')"),
        false,
      );
      assert.equal(
        await evaluate("document.body.innerText.includes('Fictional representative verification')"),
        false,
      );
      if (mode === "post404") {
        const body = (await record()).body;
        await click("安全刷新");
        await until(
          async () =>
            (await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')")) ===
            true,
        );
        assert.equal(
          await evaluate("document.querySelector('textarea[aria-label=原授权请求]').value"),
          body,
        );
        assert.equal((await record()).body, body);
      } else assert.equal(await record(), null);
    });
  }
  await verify("storage failure prevents all grant POSTs", async () => {
    await setup("real");
    await fill();
    await evaluate(
      "Storage.prototype.setItem=function(){throw Error('MOCK storage write denied')}",
    );
    await click("提交独立授权");
    await until(
      async () =>
        (await evaluate("document.body.innerText.includes('无法安全使用本机会话存储')")) === true,
    );
    assert.equal(await evaluate("window.__grantPosts.length"), 0);
    assert.equal(await record(), null);
  });
  await verify("MOCK late success after leaving never restores old evidence", async () => {
    await setup("hold", true);
    await fill("confirm-quote");
    await click("提交独立授权");
    await until(async () => (await evaluate("typeof window.__releaseGrant==='function'")) === true);
    await evaluate("window.dispatchEvent(new Event('blur'));window.__releaseGrant()");
    await until(async () => (await record()) === null);
    await evaluate("window.dispatchEvent(new Event('focus'))");
    await until(
      async () =>
        (await evaluate("!document.querySelector('.support-grid>section').inert")) === true,
    );
    assert.equal(await evaluate("!!document.querySelector('[aria-label=独立授权]')"), false);
    assert.equal(
      await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')"),
      false,
    );
  });
  await verify("actual switched employee grant403 clears cache and parent", async () => {
    await setup("real");
    await fill();
    await send("Network.setExtraHTTPHeaders", { headers: d.otherHeaders });
    await click("提交独立授权");
    await until(
      async () => (await evaluate("document.body.innerText.includes('登录身份已失效')")) === true,
    );
    assert.equal(await record(), null);
    assert.equal(await evaluate("!!document.querySelector('.support-grid')"), false);
  });
}
