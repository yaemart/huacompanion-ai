import assert from "node:assert/strict";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { checkCopyLines, type CopySubjectFixture } from "./quote-v3-copy-lines-browser";
import { acceptanceBase } from "./customer-acceptance-server";
import { staffQuoteSlot } from "../../src/components/business/quote-v3/recovery";

export async function staffCopyBrowser(
  caseID: number,
  quoteID: number,
  headers: Record<string, string>,
  other: Record<string, string>,
  title: string,
  subjects: CopySubjectFixture,
) {
  for (const width of [1440, 390]) {
    await entryBrowserDriver(async ({ send, evaluate, until }) => {
      await send("Network.setExtraHTTPHeaders", { headers });
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        mobile: false,
        deviceScaleFactor: 1,
      });
      await send("Page.navigate", { url: acceptanceBase + "/business-center?id=" + caseID });
      await until(
        async () => (await evaluate("!!document.getElementById('quote-" + quoteID + "')")) === true,
      );
      const button = (label: string) =>
        "[...document.querySelectorAll('button')].find(b=>b.textContent===" +
        JSON.stringify(label) +
        ")";
      const control = (label: string) =>
        "[...document.querySelectorAll('[aria-label=另存报价新版] label')].find(l=>Array.from(l.childNodes).filter(n=>n.nodeType===3).map(n=>n.textContent).join('').trim()===" +
        JSON.stringify(label) +
        ")?.control";
      const titleInput = control("新版报价标题");
      const price = control("目录价格");
      const cap = control("执行方");
      const change = async (element: string, value: string, kind = "input") => {
        await evaluate(`(()=>{
          const e=${element};
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(value)});
          e.dispatchEvent(new Event(${JSON.stringify(kind)},{bubbles:true}));
        })()`);
      };
      const visible = async (expr: string) =>
        await until(async () => (await evaluate(expr)) === true);
      assert.equal(
        await evaluate("!!" + button("另存新版")),
        true,
        "B13d frozen quote offers an explicit save-as editor",
      );
      await visible(button("另存新版") + ".disabled===false");
      await evaluate(button("另存新版") + ".focus()");
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
          ...(type === "keyDown" ? { text: "\r" } : {}),
        });
      await until(async () => (await evaluate(titleInput + "?.value")) === title);
      await evaluate(`(()=>{
        window.copyCalls=[];
        const original=window.fetch;
        window.fetch=async(url,init)=>{
          if(String(url).includes('/api/business/quotes-v3')) window.copyCalls.push({url:String(url),method:init?.method??'GET'});
          const r=await original(url,init);
          if(String(url).includes('resource=options') && window.holdNext){
            window.holdNext=false;
            await new Promise(resolve=>{window.releaseCopy=resolve});
          }
          return r;
        };
      })()`);
      await change(titleInput, "新版报价草稿 " + width);
      const windowStart = control("服务开始（北京时间）");
      const oldStart = String(await evaluate(windowStart + ".value"));
      await change(windowStart, "");
      await evaluate(button("查询可用价格与执行方") + ".click()");
      assert.equal(await evaluate("window.copyCalls.length"), 0);
      assert.equal(await evaluate(price + "===undefined"), true);
      await change(windowStart, oldStart);
      await evaluate(button("查询可用价格与执行方") + ".click()");
      await visible("!!" + price);
      assert.equal(await evaluate(price + ".value"), "");
      assert.equal(await evaluate(cap + ".value"), "");
      await change(price, String(await evaluate(price + ".options[1].value")), "change");
      await change(cap, String(await evaluate(cap + ".options[1].value")), "change");
      assert.ok(Number(await evaluate(price + ".value")) > 0);
      assert.ok(Number(await evaluate(cap + ".value")) > 0);
      assert.equal(
        await evaluate("document.documentElement.scrollWidth<=innerWidth"),
        true,
        "copy editor fits " + width,
      );
      await checkCopyLines({ evaluate, send, until }, change, width, subjects);
      await evaluate("window.holdNext=true;" + button("查询可用价格与执行方") + ".click()");
      await visible("typeof window.releaseCopy==='function'");
      const currency = control("报价币种");
      await change(currency, "USD", "change");
      await change(currency, "CNY", "change");
      await evaluate("window.releaseCopy()");
      await evaluate(
        "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
      );
      assert.equal(
        await evaluate(price + "===undefined"),
        true,
        "an older A response cannot populate A again",
      );
      await evaluate("window.dispatchEvent(new Event('blur'))");
      await visible(titleInput + "===undefined");
      await evaluate("window.dispatchEvent(new Event('focus'))");
      await until(async () => (await evaluate(titleInput + "?.value")) === "新版报价草稿 " + width);
      assert.equal(
        await evaluate("sessionStorage.getItem(" + JSON.stringify(staffQuoteSlot) + ")"),
        null,
      );
      assert.equal(await evaluate("window.copyCalls.every(x=>x.method==='GET')"), true);
      await send("Network.setExtraHTTPHeaders", { headers: other });
      await evaluate(button("查询可用价格与执行方") + ".click()");
      await visible("document.body.innerText.includes('登录身份已失效')");
      assert.equal(await evaluate(titleInput + "===undefined"), true);
    });
  }
  console.log(
    "PASS B13e 1440/390 fee rows, catalog filters, isolated selections and late responses",
  );
  console.log(
    "PASS B13d actual 1440/390 keyboard copy editor, exact catalog choices, A-B-A stale options, focus reauthentication, actor denial and zero writes",
  );
}

export async function staffCopyRevisionBrowser(
  caseID: number,
  headers: Record<string, string>,
  sourceTitle: string,
  advance: () => Promise<void>,
) {
  await entryBrowserDriver(async ({ send, evaluate, until }) => {
    await send("Network.setExtraHTTPHeaders", { headers });
    await send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 900,
      mobile: false,
      deviceScaleFactor: 1,
    });
    await send("Page.navigate", { url: acceptanceBase + "/business-center?id=" + caseID });
    const source =
      "[...document.querySelectorAll('button')].find(b=>b.textContent==='另存新版' && b.parentElement.textContent.includes(" +
      JSON.stringify(sourceTitle) +
      "))";
    const lookups =
      "[...document.querySelectorAll('button')].filter(b=>b.textContent==='查询可用价格与执行方')";
    const choices =
      "[...document.querySelectorAll('legend')].filter(l=>l.textContent==='本次可选目录引用').map(l=>l.parentElement)";
    await until(async () => (await evaluate(source + "?.disabled")) === false);
    const fits = await evaluate("document.documentElement.scrollWidth<=innerWidth");
    const named = await evaluate(
      source + ".getAttribute('aria-label')?.includes(" + JSON.stringify(sourceTitle) + ")??false",
    );
    await evaluate(source + ".focus()");
    for (const type of ["keyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", {
        type,
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        ...(type === "keyDown" ? { text: "\r" } : {}),
      });
    await until(async () => (await evaluate(lookups + ".length")) === 2);
    await evaluate(
      "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
    );
    const focused = await evaluate(
      "document.activeElement===document.querySelector('[aria-label=新版报价标题]')",
    );
    assert.deepEqual(
      { fits, named, focused },
      { fits: true, named: true, focused: true },
      "B13d long source fits mobile and keyboard opens the named version at its title",
    );
    await evaluate(lookups + ".forEach(b=>b.click())");
    await until(async () => (await evaluate(choices + ".length")) === 2);
    await evaluate(
      choices +
        ".forEach(s=>s.querySelectorAll('select').forEach(c=>{c.selectedIndex=1;c.dispatchEvent(new Event('change',{bubbles:true}))}))",
    );
    assert.equal(
      await evaluate(
        choices + ".every(s=>[...s.querySelectorAll('select')].every(c=>c.value!==''))",
      ),
      true,
    );
    await advance();
    await evaluate(`(()=>{
      const request=window.fetch;
      window.fetch=async(url,init)=>{
        const r=await request(url,init);
        if(String(url).includes('resource=options'))window.actualLookupStatus=r.status;
        return r;
      };
    })()`);
    await evaluate(lookups + "[0].click()");
    await until(async () => (await evaluate("window.actualLookupStatus")) === 409);
    await until(
      async () =>
        (await evaluate(
          "!document.querySelector('[aria-label=新版报价标题]') && document.body.innerText.includes('服务单或来源版本已变化')",
        )) === true,
    ).catch(() => {
      throw Error(
        "B13d native 409 must retire the entire old editor and both lines' selections before reopening",
      );
    });
    assert.equal(await evaluate(choices + ".length"), 0);
    await evaluate(source + ".click()");
    await until(async () => (await evaluate(lookups + ".length")) === 2);
    await evaluate(lookups + "[0].click()");
    await until(async () => (await evaluate(choices + ".length")) === 1);
    assert.equal(await evaluate("window.actualLookupStatus"), 200);
  });
  console.log(
    "PASS B13d a concurrent native save invalidates both old editor rows on 409, refreshed case can look up again",
  );
}
