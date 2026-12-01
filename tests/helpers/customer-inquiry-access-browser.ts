import assert from "node:assert/strict";
import { nativeAccessNavigation, reviewInquiryNavigation } from "./customer-inquiry-access-review";
import { mkdirSync, writeFileSync } from "node:fs";
import { accessRecoveryKey } from "../../src/components/customer/access-recovery";
import type { grantBrowser } from "./customer-independent-grant-browser";
export async function inquiryAccessBrowser(
  d: Parameters<typeof grantBrowser>[0] & {
    base: string;
    inquiryID: number;
    headers: Record<string, string>;
  },
) {
  const { evaluate, send, click, until } = d;
  const key = JSON.stringify(accessRecoveryKey);
  const text = async () => String(await evaluate("document.body.innerText"));
  const record = async () =>
    JSON.parse(String(await evaluate("sessionStorage.getItem(" + key + ")")));
  let script: string | undefined;
  async function enter() {
    await d.fresh();
    assert.equal(
      await evaluate(
        "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='咨询授权')",
      ),
      true,
      "current inquiry authorization must be reachable",
    );
    await click("咨询授权");
    await until(
      async () =>
        (await evaluate("new URL(location.href).searchParams.get('access')")) === "inquiry",
    );
    await until(async () =>
      String(
        await evaluate("document.querySelector('fieldset legend')?.parentElement.textContent"),
      ).includes("咨询 #" + d.inquiryID),
    );
  }
  async function verify(name: string, run: () => Promise<void>) {
    await d.verify("D3a2g " + name, async () => {
      try {
        await evaluate("sessionStorage.removeItem(" + key + ")");
        await d.fixture.checkpoint();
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
  async function instrument() {
    const r = (await send("Page.addScriptToEvaluateOnNewDocument", {
      source:
        "(()=>{const native=fetch.bind(window);window.__iPosts=[];window.__iEpoch=String(Math.random());" +
        "window.fetch=async(...args)=>{const u=String(args[0]),i=args[1]||{};" +
        "if(i.method==='POST')window.__iPosts.push({url:u,body:i.body});return native(...args);};})()",
    })) as { identifier: string };
    script = r.identifier;
  }
  async function submit() {
    await enter();
    await d.verifyAccount(d.email, "当前页无授权来源");
    await evaluate(
      "(()=>{const s=document.querySelector('[aria-label=本次授予能力]');s.value='view';s.dispatchEvent(new Event('change',{bubbles:true}));})()",
    );
    for (const [label, value] of [
      ["独立授权原因", "Fictional inquiry scope reason"],
      ["授权核验摘要", "Fictional inquiry verified evidence"],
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
  }
  await verify(
    "native navigation scopes lookup, source and capability without inheriting case data",
    async () => {
      await d.fresh();
      await d.verifyAccount(d.email, "共 26 条来源");
      await click("咨询授权");
      await until(
        async () => (await evaluate("document.querySelector('input[type=email]')?.value")) === "",
      );
      assert.doesNotMatch(await text(), /共 26 条来源|Fictional grant evidence/);
      await d.verifyAccount(d.email, "当前页无授权来源");
      assert.equal(
        await evaluate(
          "document.querySelector('[aria-label=业务授权来源]').textContent.includes('咨询 #" +
            d.inquiryID +
            "')",
        ),
        true,
      );
      for (const label of ["本次授予能力", "本次CRM能力"]) {
        assert.equal(
          await evaluate(
            "Array.from(document.querySelector('[aria-label=" +
              JSON.stringify(label) +
              "]').options).some(o=>o.value==='confirm-quote')",
          ),
          false,
        );
      }
      assert.equal(await evaluate("document.querySelector('[aria-label=CRM来源]').value"), "");
      assert.equal(
        await evaluate("document.querySelector('[aria-label=CRM来源]').options[1].value"),
        d.fixture.crm!.linkID + ":" + d.fixture.crm!.linkRevision,
      );
      mkdirSync(".local/crm-d1d-inquiry-controls", { recursive: true });
      for (const width of [1440, 390]) {
        await send("Emulation.setDeviceMetricsOverride", {
          width,
          height: 1000,
          deviceScaleFactor: 1,
          mobile: width === 390,
        });
        assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
        await evaluate("document.querySelector('[aria-label=业务授权来源]').scrollIntoView()");
        const png = (await send("Page.captureScreenshot", {
          format: "png",
          captureBeyondViewport: false,
        })) as { data: string };
        writeFileSync(
          ".local/crm-d1d-inquiry-controls/" + width + ".png",
          Buffer.from(png.data, "base64"),
        );
      }
      await send("Emulation.setDeviceMetricsOverride", {
        width: 1440,
        height: 1000,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await evaluate(
        "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='服务单授权').focus()",
      );
      assert.equal(await evaluate("document.activeElement.textContent.trim()"), "服务单授权");
      await send("Input.dispatchKeyEvent", {
        type: "keyDown",
        key: "Enter",
        code: "Enter",
        text: "\r",
        unmodifiedText: "\r",
        windowsVirtualKeyCode: 13,
      });
      await send("Input.dispatchKeyEvent", {
        type: "keyUp",
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
      });
      await until(
        async () => (await evaluate("new URL(location.href).searchParams.has('access')")) === false,
      );
      await until(
        async () => (await evaluate("document.querySelector('input[type=email]')?.value")) === "",
      );
      await until(
        async () =>
          (await evaluate(
            "(()=>{const e=document.querySelector('input[type=email]');" +
              "if(!e||e.disabled||e.closest('[inert]'))return false;" +
              "e.focus();return document.activeElement===e;})()",
          )) === true,
      );
      await send("Input.insertText", { text: d.email });
      await until(
        async () =>
          (await evaluate("document.querySelector('input[type=email]').value")) === d.email,
      );
      await until(
        async () =>
          (await evaluate(
            "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='核验客户'&&!b.disabled)",
          )) === true,
      );
      await click("核验客户");
      await until(async () => (await text()).includes("共 26 条来源"));
    },
  );
  await verify(
    "real503 retains inquiry intent across wrong target, refresh and exact-key retry",
    async () => {
      await instrument();
      await submit();
      const saved = await record();
      assert.deepEqual(JSON.parse(saved.body).target, { kind: "inquiry", id: d.inquiryID });
      assert.equal(JSON.parse(saved.body).capability, "view");
      assert.deepEqual(JSON.parse(saved.body).expected, { view: 0, confirm: 0 });
      await nativeAccessNavigation(d, "服务单授权");
      await until(async () => (await text()).includes("恢复记录与当前目标不符"));
      assert.equal(await evaluate("!!document.querySelector('[aria-label=原授权请求]')"), false);
      assert.equal(await evaluate("document.querySelector('section[inert]')!==null"), true);
      assert.equal((await record()).body, saved.body);
      const before = Number(await evaluate("window.__iPosts.length"));
      await evaluate(
        "document.querySelector('form').dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}))",
      );
      assert.equal(Number(await evaluate("window.__iPosts.length")), before);
      await nativeAccessNavigation(d, "咨询授权");
      await until(
        async () =>
          (await evaluate("document.querySelector('[aria-label=原授权请求]')?.value")) ===
          saved.body,
      );
      const epoch = await evaluate("window.__iEpoch");
      await send("Page.reload", { ignoreCache: true });
      await until(
        async () =>
          (await evaluate("window.__iEpoch")) !== epoch &&
          (await evaluate("document.readyState==='complete'")) === true,
      );
      await until(
        async () =>
          (await evaluate("document.querySelector('[aria-label=原授权请求]')?.value")) ===
          saved.body,
      );
      assert.equal((await record()).operationKey, saved.operationKey);
      await click("按原请求重试");
      await until(
        async () =>
          Number(await evaluate("window.__iPosts.length")) === 1 &&
          (await record())?.state === "unknown",
      );
      assert.deepEqual(await evaluate("window.__iPosts[0]"), {
        url: "/api/customer/access",
        body: saved.body,
      });
      assert.equal(await evaluate("new URL(location.href).searchParams.get('access')"), "inquiry");
      assert.equal(await evaluate("document.querySelector('input[type=email]')?.value"), "");
    },
  );
  await verify("late inquiry lookup cannot populate a service-case editor", async () => {
    await enter();
    await evaluate(
      "(()=>{const native=fetch.bind(window);window.fetch=async(...args)=>{" +
        "const r=await native(...args);const i=args[1]||{};" +
        "if(i.method==='POST'&&JSON.parse(i.body||'{}').action==='resolve-account')" +
        "return new Promise(resolve=>{window.__releaseInquiryLookup=()=>resolve(r);});return r;};})()",
    );
    await evaluate("document.querySelector('input[type=email]').focus()");
    await send("Input.insertText", { text: d.email });
    await click("核验客户");
    await until(
      async () => (await evaluate("typeof window.__releaseInquiryLookup==='function'")) === true,
    );
    await click("服务单授权");
    await until(
      async () => (await evaluate("document.querySelector('input[type=email]')?.value")) === "",
    );
    await evaluate("window.__releaseInquiryLookup()");
    await until(
      async () =>
        (await evaluate("document.querySelector('input[type=email]')?.disabled")) === false,
    );
    assert.equal(await evaluate("!!document.querySelector('[aria-label=业务授权来源]')"), false);
    assert.doesNotMatch(await text(), /客户 #|代表证据/);
  });
  await verify(
    "actual staff switch refuses inquiry replay and removes original cache and parent",
    async () => {
      await instrument();
      await submit();
      await send("Network.setExtraHTTPHeaders", { headers: d.otherHeaders });
      await click("按原请求重试");
      await until(async () => (await text()).includes("登录身份已失效"));
      assert.equal(await evaluate("!!document.querySelector('[aria-label=原授权请求]')"), false);
      assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
      assert.equal(await evaluate("sessionStorage.getItem(" + key + ")"), null);
    },
  );
  await reviewInquiryNavigation(d);
}
