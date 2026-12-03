import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { entryBrowserDriver, entryBodyText } from "./inquiry-entry-browser-driver";
import { acceptanceBase } from "./customer-acceptance-server";

export async function trialReadinessBrowser(
  headers: Record<string, string>,
  options: Parameters<typeof entryBrowserDriver>[1] = {},
) {
  await entryBrowserDriver(async ({ send, evaluate, until, click }) => {
    await send("Network.setExtraHTTPHeaders", { headers });
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `(()=>{
      const native=window.fetch.bind(window);window.__readyPosts=[];window.__readyMode='network';
      window.fetch=async(input,init)=>{
        if(String(input)==='/api/intake'&&init?.method==='POST'){
          window.__readyPosts.push({body:init.body,key:init.headers['Idempotency-Key']});
          if(window.__readyMode==='network')throw TypeError('MOCK failed transport only');
          if(window.__readyMode==='unknown')return new Response('{}',{status:503});
        }
        return native(input,init);
      };
    })()`,
    });
    const text = () => entryBodyText(evaluate, true);
    const errorText = async () =>
      String(await evaluate("document.querySelector('form > .error-summary')?.textContent ?? ''"));
    const input = async (id: string, value: string) => {
      await evaluate(`document.getElementById(${JSON.stringify(id)}).focus()`);
      await send("Input.insertText", { text: value });
    };
    for (const locale of ["en", "zh"]) {
      await send("Emulation.setDeviceMetricsOverride", {
        width: 390,
        height: 844,
        deviceScaleFactor: 1,
        mobile: false,
      });
      await send("Page.navigate", { url: `${acceptanceBase}/${locale}/request` });
      await until(async () =>
        (await text()).includes(locale === "en" ? "Restricted testing" : "受限测试"),
      );
      assert.doesNotMatch(await text(), /local test database|本地测试数据库/);
      await until(
        async () =>
          (await evaluate(
            "Object.keys(document.querySelector('form')||{}).some(k=>k.startsWith('__reactProps$'))",
          )) === true,
      );
      await evaluate("document.querySelectorAll('.category-grid input')[3].click()");
      await until(
        async () =>
          (await evaluate(
            "document.querySelectorAll('.category-grid label')[3].classList.contains('chosen')",
          )) === true,
      );
      await evaluate(`
        const select=document.getElementById('city');select.value='Shanghai';
        select.dispatchEvent(new Event('change',{bubbles:true}));`);
      await click(locale === "en" ? "Continue" : "继续");
      await until(async () => (await evaluate("!!document.getElementById('people')")) === true);
      await evaluate("document.querySelector('.form-body input[type=checkbox]').click()");
      await click(locale === "en" ? "Continue" : "继续");
      await until(async () => (await evaluate("!!document.getElementById('name')")) === true);
      await input("name", "Fictional readiness");
      await input("email", "fictional-readiness@example.invalid");
      await click(locale === "en" ? "Continue" : "继续");
      await until(
        async () => (await evaluate("!!document.querySelector('.consent input')")) === true,
      );
      assert.doesNotMatch(await text(), /local test database|本地测试数据库/);
      await evaluate("document.querySelector('.consent input').focus()");
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: " ",
          code: "Space",
          windowsVirtualKeyCode: 32,
        });
      await evaluate("document.querySelector('button[type=submit]').focus()");
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          text: type === "keyDown" ? "\r" : undefined,
          unmodifiedText: type === "keyDown" ? "\r" : undefined,
          windowsVirtualKeyCode: 13,
        });
      const closed = locale === "en" ? "Submissions are closed" : "入口已关闭";
      const unknown = locale === "en" ? "Saving could not be confirmed" : "无法确认保存";
      try {
        await until(async () => (await errorText()).includes(unknown));
      } catch (error) {
        console.error(
          "READINESS DIAGNOSTIC",
          await text(),
          await evaluate(
            "JSON.stringify({posts:window.__readyPosts," +
              "consent:document.querySelector('.consent input')?.checked," +
              "buttons:[...document.querySelectorAll('button')]" +
              ".map(b=>({text:b.textContent,disabled:b.disabled}))})",
          ),
        );
        throw error;
      }
      assert.equal(await evaluate("document.querySelector('.form-body').disabled"), true);
      assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth+1"), true);
      const posts = await evaluate("JSON.stringify(window.__readyPosts)");
      assert.equal(JSON.parse(String(posts)).length, 1);
      for (const mode of ["unknown", "native"]) {
        await evaluate(`window.__readyMode=${JSON.stringify(mode)}`);
        await click(locale === "en" ? "Submit test request" : "提交测试信息");
        const expected = mode === "native" ? closed : unknown;
        await until(async () => (await errorText()).includes(expected));
        await until(
          async () =>
            (await evaluate("document.querySelector('button[type=submit]').disabled")) ===
            (mode === "native"),
        );
        if (mode !== "native") assert.ok(!(await errorText()).includes(closed));
      }
      const all = JSON.parse(String(await evaluate("JSON.stringify(window.__readyPosts)")));
      assert.equal(all.length, 3);
      for (const post of all) assert.deepEqual(post, all[0]);
      assert.match(await errorText(), locale === "en" ? /earlier.*unknown/ : /此前.*未知/);
      await evaluate("document.querySelector('form').requestSubmit()");
      await evaluate(
        "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
      );
      assert.equal(await evaluate("window.__readyPosts.length"), 3);
      assert.equal(await evaluate("!!document.querySelector('.preview-result')"), false);
      await evaluate(
        "document.querySelector('form > .error-summary').scrollIntoView({block:'center',behavior:'instant'})",
      );
      await evaluate(
        "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
      );
      const screenshot = await send("Page.captureScreenshot", { format: "png" });
      const archive = resolve("..", "trial-readiness");
      mkdirSync(archive, { recursive: true, mode: 0o700 });
      writeFileSync(resolve(archive, `${locale}-390.png`), Buffer.from(screenshot.data!, "base64"));
      console.log(
        `PASS readiness ${locale}390/native keyboard/real closed503, failed transports preserve original key/body`,
      );
    }
  }, options);
}
