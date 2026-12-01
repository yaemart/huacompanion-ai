import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { accessRecoveryKey } from "../../src/components/customer/access-recovery";
import type { grantBrowser } from "./customer-independent-grant-browser";
export async function crmGrantBrowser(d: Parameters<typeof grantBrowser>[0]) {
  const { send, evaluate, click, until } = d,
    key = JSON.stringify(accessRecoveryKey);
  const field = (label: string) =>
    "document.querySelector('[aria-label=" + JSON.stringify(label) + "]')";
  const val = (label: string) => evaluate(field(label) + ".value");
  const record = async () =>
    JSON.parse(String(await evaluate("sessionStorage.getItem(" + key + ")")));
  async function select(label: string, value: string) {
    await evaluate(
      "(()=>{const e=" +
        field(label) +
        ";e.value=" +
        JSON.stringify(value) +
        ";e.dispatchEvent(new Event('change',{bubbles:true}));})()",
    );
  }
  async function fill(cap = "view") {
    await select("CRM来源", d.fixture.crm!.linkID + ":" + d.fixture.crm!.linkRevision);
    await select("本次CRM能力", cap);
    for (const [label, text] of [
      ["CRM授权原因", "Fictional exact CRM grant reason"],
      ["CRM核验摘要", "Fictional verified representative evidence"],
    ]) {
      await evaluate(field(label) + ".focus()");
      await send("Input.insertText", { text });
    }
    if (cap === "confirm-quote") {
      assert.equal(
        await evaluate(
          "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='提交CRM授权').disabled",
        ),
        true,
      );
      await evaluate("document.querySelector('input[name=crmRepresentative]').click()");
    }
    await evaluate("document.querySelector('input[name=crmAcknowledged]').click()");
    await until(
      async () =>
        (await evaluate(
          "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='提交CRM授权'&&!b.disabled)",
        )) === true,
    );
  }
  let script: string | undefined;
  async function setup(mode: string, success = false) {
    await evaluate(
      "sessionStorage.removeItem(" +
        key +
        ");sessionStorage.removeItem('__mock_crm_committed');sessionStorage.removeItem('__mock_crm_revision')",
    );
    const r = (await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(()=>{
   const native=fetch.bind(window);window.__cMode=MODE;window.__cPosts=[];window.__cStatuses=[];window.__cReads=[];
   window.__cStored=JSON.parse(sessionStorage.getItem('__mock_crm_committed')||"null");
   window.__cRevision=Number(sessionStorage.getItem('__mock_crm_revision')||1);
   function accept(body,input){
    if(window.__cStored?.body===body)return {...window.__cStored.receipt,replayed:true};
    const receipt={customerID:input.customerID,target:input.target,revisions:{...input.expected},changedCount:1,replayed:false};
    receipt.revisions[input.capability==="view"?"view":"confirm"]++;
    window.__cStored={body,input,receipt};sessionStorage.setItem('__mock_crm_committed',JSON.stringify(window.__cStored));return receipt;
   }
   window.fetch=async(...args)=>{
    const url=String(args[0]),init=args[1]||{},input=init.method==="POST"&&typeof init.body==="string"?JSON.parse(init.body):null;
    if(url==="/api/customer/access"&&input?.action==="grant"&&input.origin?.kind==="crm-link"){
     window.__cPosts.push(init.body);
     if(window.__cMode==="conflict")return new Response("{}",{status:409});
     if(window.__cMode==="404")return {status:404,json:()=>new Promise(()=>{})};
     if(window.__cMode==="loss"){accept(init.body,input);throw Error("MOCK committed CRM grant response loss");}
     if(window.__cMode==="success")return new Response(JSON.stringify(accept(init.body,input)),{status:200});
     const r=await native(...args);window.__cStatuses.push(r.status);return r;
    }
    const r=await native(...args);
    if(url.startsWith("/api/customer/access?")&&new URL(url,location.origin).searchParams.get("resource")==="grants"&&r.ok){
     const data=await r.json();window.__cReads.push(url);
     if(window.__cMode==="none")data.crmSource=null;
     if(window.__cStored){
      const saved=window.__cStored,slot=saved.input.capability==="view"?"view":"confirm";
      data.revisions=saved.receipt.revisions;data.activeSources[slot]++;
      data.capabilities={view:data.activeSources.view>0,confirm:data.activeSources.view>0&&data.activeSources.confirm>0};
      data.docs=data.docs.map(s=>({...s,revision:data.revisions[s.capability==="view"?"view":"confirm"]}));
      data.docs.push({grantID:data.docs[0]?.grantID||9996,sourceID:9999,capability:saved.input.capability,
       revision:data.revisions[slot],kind:"crm-link",evidence:saved.input.evidence,reason:saved.input.reason,
       grantedAt:"2026-12-01T00:00:00Z",revokedAt:null});data.totalDocs++;data.hasMore=false;
     }
     if(window.__cRevision!==1){
      data.crmSource={...data.crmSource,linkRevision:window.__cRevision};
      data.revisions={view:3,confirm:0};data.activeSources={view:1,confirm:0};data.capabilities={view:true,confirm:false};
      data.docs=data.docs.filter(s=>s.kind!=="crm-link").map(s=>({...s,revision:3}));
      data.totalDocs=data.docs.length;data.hasMore=false;
     }
     window.__cBasis=data;return new Response(JSON.stringify(data),{status:r.status,headers:r.headers});
    }
    return r;
   };
  })()`.replace("MODE", JSON.stringify(mode)),
    })) as { identifier: string };
    script = r.identifier;
    await d.fresh();
    await d.verifyAccount(
      success ? d.fixture.grantSuccess!.email : d.email,
      success ? "共 1 条来源" : "共 26 条来源",
    );
    assert.equal(await evaluate("!!document.querySelector('[aria-label=CRM来源授权]')"), true);
    assert.equal(await val("CRM来源"), "");
    assert.equal(await val("本次CRM能力"), "");
    assert.equal(
      await evaluate("document.querySelector('input[name=crmAcknowledged]').checked"),
      false,
    );
  }
  async function verify(name: string, run: () => Promise<void>) {
    await d.verify("D3a2f " + name, async () => {
      try {
        await run();
        await d.fixture.unchanged();
      } finally {
        await evaluate(
          "sessionStorage.removeItem(" +
            key +
            ");sessionStorage.removeItem('__mock_crm_committed');sessionStorage.removeItem('__mock_crm_revision')",
        );
        if (script) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
        script = undefined;
        await d.fresh();
      }
    });
  }
  await d.fixture.checkpoint();
  await verify(
    "real503 exact selected origin revision; reload original request and responsive Enter",
    async () => {
      await setup("real");
      await fill();
      for (const width of [1440, 390]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: width === 390,
        });
        await evaluate(
          field("CRM来源授权") + ".scrollIntoView({block:'start',behavior:'instant'})",
        );
        assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
        const png = (await send("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: false,
        })) as { data: string };
        mkdirSync(".local/crm-d1d-crm-grants", { recursive: true });
        writeFileSync(
          ".local/crm-d1d-crm-grants/" + width + ".png",
          Buffer.from(png.data, "base64"),
        );
      }
      await evaluate(
        "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='提交CRM授权').focus()",
      );
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          text: type === "keyDown" ? "\r" : undefined,
          windowsVirtualKeyCode: 13,
        });
      await until(async () => (await evaluate("window.__cStatuses.includes(503)")) === true);
      const draft = await record(),
        input = JSON.parse(draft.body);
      assert.deepEqual(input.origin, {
        kind: "crm-link",
        linkID: d.fixture.crm!.linkID,
        linkRevision: 1,
      });
      assert.deepEqual(input.expected, { view: 25, confirm: 1 });
      assert.equal(input.customerID, d.fixture.customerID);
      assert.equal(input.expectedActorID, d.fixture.staffID);
      assert.deepEqual(input.target, { kind: "service-case", id: d.caseID });
      await send("Page.reload", { ignoreCache: true });
      await until(
        async () =>
          (await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')")) === true,
      );
      assert.equal((await record()).body, draft.body);
      await click("按原请求重试");
      await until(async () => (await evaluate("window.__cStatuses.includes(503)")) === true);
      assert.deepEqual(await evaluate("window.__cPosts"), [draft.body]);
    },
  );
  await verify(
    "MOCK explicit quote representative success clears input and reloads source basis",
    async () => {
      await setup("success", true);
      await fill("confirm-quote");
      await click("提交CRM授权");
      await until(async () => (await record()) === null && (await val("CRM核验摘要")) === "");
      await until(
        async () =>
          (await evaluate("window.__cReads.length>=2&&window.__cBasis.revisions.confirm===1")) ===
          true,
      );
      assert.equal(await val("CRM来源"), "");
      assert.equal(await val("本次CRM能力"), "");
      assert.equal(
        await evaluate("document.querySelector('input[name=crmAcknowledged]').checked"),
        false,
      );
      const input = JSON.parse(String(await evaluate("window.__cPosts[0]")));
      assert.equal(input.capability, "confirm-quote");
      assert.deepEqual(input.expected, { view: 1, confirm: 0 });
    },
  );
  await verify(
    "MOCK CRM revision changes after committed loss; replay never rewrites original link or key",
    async () => {
      await setup("loss", true);
      await fill();
      await click("提交CRM授权");
      await until(async () => (await record())?.state === "unknown");
      const body = (await record()).body;
      await evaluate("sessionStorage.setItem('__mock_crm_revision','3')");
      await send("Page.reload", { ignoreCache: true });
      await until(
        async () =>
          (await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')")) === true,
      );
      assert.equal((await record()).body, body);
      assert.equal(await evaluate("window.__cBasis.crmSource.linkRevision"), 3);
      assert.equal(JSON.parse(body).origin.linkRevision, 1);
      await evaluate("window.__cMode='success'");
      await click("按原请求重试");
      await until(async () => (await record()) === null);
      assert.deepEqual(await evaluate("window.__cPosts"), [body]);
      assert.deepEqual(await evaluate("window.__cBasis.revisions"), { view: 3, confirm: 0 });
    },
  );
  await verify(
    "MOCK409 keeps editable evidence and later edits survive original replay",
    async () => {
      await setup("conflict", true);
      await fill();
      await click("提交CRM授权");
      await until(async () => (await record())?.state === "editing");
      const body = (await record()).body;
      await evaluate(field("CRM核验摘要") + ".focus()");
      await send("Input.insertText", { text: " Fictional later unsubmitted edit" });
      const edited = await val("CRM核验摘要");
      await evaluate("window.__cMode='success'");
      await click("按原请求重试");
      await until(async () => (await record()) === null);
      assert.equal(await val("CRM核验摘要"), edited);
      assert.deepEqual(await evaluate("window.__cPosts"), [body, body]);
    },
  );
  await verify(
    "MOCK source A-B-A and newer revision require fresh explicit consent and source choice",
    async () => {
      await setup("real", true);
      await fill();
      const source = String(await val("CRM来源"));
      await select("CRM来源", "");
      await select("CRM来源", source);
      assert.equal(
        await evaluate("document.querySelector('input[name=crmAcknowledged]').checked"),
        false,
      );
      await evaluate(
        field("CRM来源授权") + ".dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))",
      );
      assert.equal(await evaluate("window.__cPosts.length"), 0);
      await evaluate("window.__cRevision=3");
      await click("重新核对授权");
      await until(
        async () =>
          (await evaluate(
            "window.__cBasis.crmSource.linkRevision===3&&document.querySelector('[aria-label=业务授权来源]').getAttribute('aria-busy')==='false'",
          )) === true,
      );
      assert.equal(
        await evaluate("document.querySelector('input[name=crmAcknowledged]').checked"),
        false,
      );
      await evaluate(
        field("CRM来源授权") + ".dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))",
      );
      assert.equal(await evaluate("window.__cPosts.length"), 0);
    },
  );
  await verify(
    "review1 repeated main submit after409 keeps original CRM key and body",
    async () => {
      await setup("conflict", true);
      await fill();
      await click("提交CRM授权");
      await until(async () => (await record())?.state === "editing");
      const first = await record();
      await click("提交CRM授权");
      await until(async () => (await evaluate("window.__cPosts.length")) === 2);
      assert.equal((await record()).operationKey, first.operationKey);
      assert.deepEqual(await evaluate("window.__cPosts"), [first.body, first.body]);
    },
  );
  for (const mode of ["editABA", "sameRead", "newRead"]) {
    await verify("review2 confirm-quote clears both consents " + mode, async () => {
      await setup("real", true);
      await fill("confirm-quote");
      assert.equal(
        await evaluate("document.querySelector('input[name=crmRepresentative]').checked"),
        true,
      );
      assert.equal(
        await evaluate("document.querySelector('input[name=crmAcknowledged]').checked"),
        true,
      );
      if (mode === "editABA") {
        const selected = String(await val("CRM来源"));
        await select("CRM来源", "");
        await select("CRM来源", selected);
      } else {
        const count = Number(await evaluate("window.__cReads.length"));
        if (mode === "newRead") await evaluate("window.__cRevision=3");
        await click("重新核对授权");
        await until(
          async () =>
            (await evaluate(
              "window.__cReads.length>" +
                count +
                "&&document.querySelector('[aria-label=业务授权来源]').getAttribute('aria-busy')==='false'",
            )) === true,
        );
      }
      assert.equal(
        await evaluate("document.querySelector('input[name=crmRepresentative]').checked"),
        false,
      );
      assert.equal(
        await evaluate("document.querySelector('input[name=crmAcknowledged]').checked"),
        false,
      );
      await evaluate(
        field("CRM来源授权") + ".dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))",
      );
      assert.equal(await evaluate("window.__cPosts.length"), 0);
      if (mode === "newRead") {
        assert.notEqual(await val("CRM来源"), d.fixture.crm!.linkID + ":3");
        await evaluate("document.querySelector('input[name=crmRepresentative]').click()");
        await evaluate(
          field("CRM来源授权") +
            ".dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))",
        );
        assert.equal(await evaluate("window.__cPosts.length"), 0);
        await select("CRM来源", d.fixture.crm!.linkID + ":3");
        await evaluate("document.querySelector('input[name=crmRepresentative]').click()");
        await evaluate("document.querySelector('input[name=crmAcknowledged]').click()");
        await evaluate("window.__cMode='conflict'");
        await click("提交CRM授权");
        await until(async () => (await record())?.state === "editing");
        assert.equal(JSON.parse((await record()).body).origin.linkRevision, 3);
      }
    });
  }
  await verify("MOCK no current source disables CRM without independent fallback", async () => {
    await setup("none", true);
    assert.equal(
      await evaluate("document.querySelector('[aria-label=CRM来源授权] fieldset').disabled"),
      true,
    );
    assert.equal(
      await evaluate("document.querySelector('[aria-label=独立授权] fieldset').disabled"),
      false,
    );
    await evaluate(
      field("CRM来源授权") + ".dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))",
    );
    assert.equal(await evaluate("window.__cPosts.length"), 0);
  });
  await verify(
    "MOCK404 headers withdraw CRM evidence; original request remains private",
    async () => {
      await setup("404", true);
      await fill();
      await click("提交CRM授权");
      await until(
        async () =>
          (await evaluate("!!document.querySelector('[aria-label=CRM来源授权]')")) === false,
      );
      assert.equal(
        await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')"),
        false,
      );
      assert.equal(JSON.parse((await record()).body).origin.linkRevision, 1);
    },
  );
  await verify(
    "actual switched employee CRM grant403 removes parent and cached command",
    async () => {
      await setup("real", true);
      await fill();
      await send("Network.setExtraHTTPHeaders", { headers: d.otherHeaders });
      await click("提交CRM授权");
      await until(
        async () => (await evaluate("document.body.innerText.includes('登录身份已失效')")) === true,
      );
      assert.equal(await record(), null);
      assert.equal(await evaluate("!!document.querySelector('.support-grid')"), false);
    },
  );
}
