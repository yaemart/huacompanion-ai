import assert from "node:assert/strict";
import type { inquiryAccessBrowser } from "./customer-inquiry-access-browser";
import { accessRecoveryKey } from "../../src/components/customer/access-recovery";
type Browser = Parameters<typeof inquiryAccessBrowser>[0];
export async function nativeAccessNavigation(d: Browser, label: string) {
  await d.until(
    async () =>
      (await d.evaluate(
        "(()=>{const e=Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===" +
          JSON.stringify(label) +
          ");if(!e||e.disabled||e.closest('[inert]'))return false;" +
          "e.scrollIntoView();e.focus();return document.activeElement===e;})()",
      )) === true,
  );
  await d.send("Input.dispatchKeyEvent", {
    type: "keyDown",
    key: "Enter",
    code: "Enter",
    text: "\r",
    unmodifiedText: "\r",
    windowsVirtualKeyCode: 13,
  });
  await d.send("Input.dispatchKeyEvent", {
    type: "keyUp",
    key: "Enter",
    code: "Enter",
    windowsVirtualKeyCode: 13,
  });
}
export async function reviewInquiryNavigation(d: Browser) {
  const { send, evaluate, until, click } = d;
  const scope = d.fixture.inquiryScope!;
  assert.ok(scope);
  const key = JSON.stringify(accessRecoveryKey);
  const text = async () => String(await evaluate("document.body.innerText"));
  const record = async () =>
    JSON.parse(String(await evaluate("sessionStorage.getItem(" + key + ")")));
  const hasCase = () =>
    evaluate(
      "Array.from(document.querySelectorAll('section.support-panel h2')).some(e=>e.textContent.trim().startsWith('#" +
        d.caseID +
        " '))",
    );
  let script: string | undefined;
  async function setup(mode = "normal") {
    const r = (await send("Page.addScriptToEvaluateOnNewDocument", {
      source:
        "(()=>{const native=fetch.bind(window);window.__reviewEpoch=String(Math.random());window.__reviewMode=" +
        JSON.stringify(mode) +
        ";" +
        "window.__reviewStatuses=[];window.__reviewPosts=[];window.fetch=async(...args)=>{const u=String(args[0]),i=args[1]||{};" +
        "if(u==='/api/customer/access'&&i.method==='POST')window.__reviewPosts.push(i.body);" +
        "if(u.startsWith('/api/business/ai?')&&window.__reviewMode==='ai-read')" +
        "return new Promise(resolve=>{window.__releaseReview=async()=>{const r=await native(...args);" +
        "window.__reviewAIStatus=r.status;resolve(r);};});" +
        "if(u.startsWith('/api/business/ai?')&&window.__reviewMode==='ai-write')" +
        "return new Response(JSON.stringify({enabled:false,tasks:[{id:99,status:'unconfigured',error:null,result:null}]}));" +
        "if(i.method==='POST'&&((u==='/api/business/ai'&&window.__reviewMode==='ai-write')||" +
        "(u==='/api/customer/links'&&window.__reviewMode==='legacy-write')))" +
        "return new Promise(resolve=>{window.__releaseReview=()=>resolve(new Response('{}',{status:403}));});" +
        "const r=await native(...args);window.__reviewStatuses.push({url:u,status:r.status});return r;};})()",
    })) as { identifier: string };
    script = r.identifier;
  }
  async function open(kind = "service-case", operator = false) {
    await send("Network.setExtraHTTPHeaders", { headers: operator ? scope.headers : d.headers });
    const url =
      d.base +
      "/business-center?id=" +
      d.caseID +
      (kind === "inquiry" ? "&access=inquiry" : "") +
      "&reviewCase=" +
      Math.random();
    await send("Page.navigate", { url });
    await until(
      async () =>
        (await evaluate(
          "document.readyState==='complete'&&!!document.querySelector('input[type=email]')",
        )) === true,
    );
  }
  async function verify(name: string, run: () => Promise<void>) {
    await d.verify("D3a2g final " + name, async () => {
      try {
        await evaluate("sessionStorage.removeItem(" + key + ")");
        await d.fixture.checkpoint();
        await setup(
          name.includes("AI read")
            ? "ai-read"
            : name.includes("AI write")
              ? "ai-write"
              : name.includes("legacy write")
                ? "legacy-write"
                : "normal",
        );
        await run();
        await d.fixture.unchanged();
      } finally {
        if (script) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
        script = undefined;
        await send("Network.setExtraHTTPHeaders", { headers: d.headers });
        await evaluate("sessionStorage.removeItem(" + key + ")");
        await d.fresh();
      }
    });
  }
  async function submitOperator() {
    await open("inquiry", true);
    await d.verifyAccount(d.email, "当前页无授权来源");
    await evaluate(
      "(()=>{const e=document.querySelector('[aria-label=本次授予能力]');e.value='view';e.dispatchEvent(new Event('change',{bubbles:true}));})()",
    );
    for (const [label, value] of [
      ["独立授权原因", "Fictional original inquiry reason"],
      ["授权核验摘要", "Fictional original inquiry evidence"],
    ]) {
      await evaluate(
        "document.querySelector('[aria-label=" + JSON.stringify(label) + "]').focus()",
      );
      await send("Input.insertText", { text: value });
    }
    await evaluate("document.querySelector('input[name=independent]').click()");
    await until(
      async () =>
        (await evaluate(
          "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='提交独立授权'&&!b.disabled)",
        )) === true,
    );
    await click("提交独立授权");
    await until(async () => (await record())?.state === "unknown");
    assert.equal(JSON.parse((await record()).body).expectedActorID, scope.staffID);
  }
  for (const kind of ["service-case", "inquiry"])
    await verify("native scope404 keeps parent withdrawn across " + kind + " switch", async () => {
      await open(kind, true);
      await d.verifyAccount(d.email, kind === "inquiry" ? "当前页无授权来源" : "共 26 条来源");
      assert.equal(await hasCase(), true);
      const restore = await scope.transfer();
      try {
        await click("重新核对授权");
        await until(async () => (await hasCase()) === false);
        assert.equal(
          await evaluate(
            "window.__reviewStatuses.some(r=>r.status===404&&r.url.includes('resource=grants'))",
          ),
          true,
        );
        await nativeAccessNavigation(d, kind === "inquiry" ? "服务单授权" : "咨询授权");
        assert.equal(
          await hasCase(),
          false,
          "scope404 must withdraw the parent snapshot across kind changes",
        );
        assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
        await send("Page.reload", { ignoreCache: true });
        await until(async () => (await evaluate("document.readyState==='complete'")) === true);
        assert.equal(await hasCase(), false);
      } finally {
        await restore();
      }
    });
  for (const lost of [false, true])
    await verify("original inquiry recovery after real case reparent " + lost, async () => {
      await submitOperator();
      const saved = await record(),
        restoreCase = await scope.reparent();
      let restoreOwner: (() => Promise<void>) | undefined;
      try {
        if (lost) restoreOwner = await scope.transfer();
        const epoch = await evaluate("window.__reviewEpoch");
        await send("Page.reload", { ignoreCache: true });
        await until(
          async () =>
            (await evaluate("window.__reviewEpoch")) !== epoch &&
            (await evaluate("document.readyState==='complete'")) === true,
        );
        await nativeAccessNavigation(d, "返回原咨询核对");
        if (lost) {
          await until(
            async () =>
              (await evaluate(
                "window.__reviewStatuses.some(r=>r.status===404&&r.url.includes('resource=grants'))",
              )) === true,
          );
          assert.equal(
            await evaluate("!!document.querySelector('[aria-label=原授权请求]')"),
            false,
          );
          assert.equal((await record()).body, saved.body);
          assert.equal(await hasCase(), false);
        } else {
          await until(
            async () =>
              (await evaluate("document.querySelector('[aria-label=原授权请求]')?.value")) ===
              saved.body,
          );
          assert.equal(
            await evaluate("new URL(location.href).searchParams.get('recoverInquiry')"),
            String(d.inquiryID),
          );
          const before = await evaluate("window.__reviewEpoch");
          await send("Page.reload", { ignoreCache: true });
          await until(
            async () =>
              (await evaluate("window.__reviewEpoch")) !== before &&
              (await evaluate("document.querySelector('[aria-label=原授权请求]')?.value")) ===
                saved.body,
          );
          await click("按原请求重试");
          await until(
            async () =>
              (await evaluate("window.__reviewPosts.length")) === 1 &&
              (await record())?.state === "unknown",
          );
          assert.equal(await evaluate("window.__reviewPosts[0]"), saved.body);
          assert.equal((await record()).operationKey, saved.operationKey);
          assert.deepEqual(JSON.parse((await record()).body).target, {
            kind: "inquiry",
            id: d.inquiryID,
          });
        }
      } finally {
        if (restoreOwner) await restoreOwner();
        await restoreCase();
      }
    });
  for (const ai of [false, true])
    await verify(
      "MOCK held " + (ai ? "AI write" : "legacy write") + " fences kind and retains refusal",
      async () => {
        await open();
        if (ai)
          await until(
            async () =>
              (await evaluate(
                "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='取消任务')",
              )) === true,
          );
        else {
          await until(
            async () =>
              (await evaluate(
                "!document.querySelector('input[type=email]').closest('[inert]')",
              )) === true,
          );
          await evaluate("document.querySelector('input[type=email]').focus()");
          await send("Input.insertText", { text: d.email });
          await evaluate("document.querySelector('fieldset fieldset textarea').focus()");
          await send("Input.insertText", { text: "Fictional legacy revoke reason" });
        }
        await click(ai ? "取消任务" : "撤销关联");
        await until(
          async () => (await evaluate("typeof window.__releaseReview==='function'")) === true,
        );
        try {
          assert.equal(
            await evaluate(
              "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='咨询授权').disabled",
            ),
            true,
          );
          await click("咨询授权");
          assert.equal(await evaluate("new URL(location.href).searchParams.get('access')"), null);
        } finally {
          await evaluate("window.__releaseReview()");
        }
        await until(async () => (await text()).includes("登录身份已失效"));
        assert.equal(await hasCase(), false);
      },
    );
  await verify("native held AI read refuses current parent after kind switch", async () => {
    await open();
    await until(
      async () => (await evaluate("typeof window.__releaseReview==='function'")) === true,
    );
    await nativeAccessNavigation(d, "咨询授权");
    await send("Network.setExtraHTTPHeaders", {
      headers: { authorization: "JWT intentionally-invalid-native-session" },
    });
    await evaluate("window.__releaseReview()");
    assert.equal(await evaluate("window.__reviewAIStatus"), 403);
    await until(async () => (await text()).includes("登录身份已失效"));
    assert.equal(await hasCase(), false);
  });
}
