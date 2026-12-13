import assert from "node:assert/strict";
import { acceptanceBase } from "./customer-acceptance-server";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";

type Fixture = {
  caseID: number;
  team: number;
  capability: number;
  amount: number;
  costID: number;
  headers: Record<string, string>;
  fixed: boolean;
  changedIdentity?: Record<string, string>;
  mutate?: (op: "overlap" | "restoreCost" | "revise" | "restoreCapability") => Promise<void>;
  replacePrice?: () => Promise<void>;
};
export async function staffPricingBrowser(f: Fixture) {
  for (const width of [1440, 390]) {
    await entryBrowserDriver(async ({ send, evaluate, until }) => {
      await send("Network.setExtraHTTPHeaders", { headers: f.headers });
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        mobile: false,
        deviceScaleFactor: 1,
      });
      await send("Page.navigate", { url: acceptanceBase + "/business-center?id=" + f.caseID });
      const desk = "document.querySelector('[aria-label=另存报价新版]')";
      const rows = `[...${desk}.querySelectorAll('fieldset')].filter(x=>/^费用 [0-9]+$/.test(x.firstElementChild?.textContent))`;
      const row = rows + "[0]";
      const button = (root: string, label: string) =>
        `[...${root}.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
      const control = (label: string, root = row) =>
        `[...${root}.querySelectorAll('label')].find(l=>l.firstChild.textContent.trim()===${JSON.stringify(label)})?.control`;
      const wait = (expr: string) => until(async () => (await evaluate(expr)) === true);
      const set = async (label: string, value: string, root = row) => {
        await evaluate(`(()=>{
          const e=${control(label, root)};
          Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(value)});
          e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));
        })()`);
      };
      await wait(`!!${desk} && ${button(desk, "另存新版")}?.disabled===false`);
      await evaluate(button(desk, "另存新版") + ".click()");
      await evaluate(`(()=>{
        const request=window.fetch;
        window.pricingReads=[];
        window.fetch=async(url,init)=>{
          if(!String(url).includes('/api/business/quotes-v3')) return request(url,init);
          const headers=new Headers(init?.headers);
          if(String(url).includes("cost-options")) window.latestCostRequest=[url, {...init, signal:undefined}];
          window.pricingReads.push([String(url),init?.method??'GET',headers.get('X-Quote-Team'),headers.get('X-Quote-Reference')]);
          const response=await request(url,init);
          if(window.holdPriceCost && String(url).includes('cost-options')){
            window.holdPriceCost=false;
            await new Promise(resolve=>{window.releasePriceCost=resolve});
          }
          return response;
        };
      })()`);
      await evaluate(button(row, "查询可用价格与执行方") + ".click()");
      await wait("!!" + control("目录价格"));
      const priceID = String(await evaluate(control("目录价格") + ".options[1].value"));
      await set("目录价格", priceID);
      const preview = row + ".querySelector('[aria-label=本行对客价格预览]')";
      assert.equal(
        await evaluate("!!" + preview),
        true,
        "B13g selected price offers a dedicated customer price preview",
      );
      await set("数量", "2");
      if (f.fixed) {
        assert.match(String(await evaluate(preview + ".textContent")), /200\.00 CNY/);
        await evaluate(control("调整目录单价") + ".click()");
      } else {
        assert.equal(await evaluate(control("成交单价") + ".value"), "");
        assert.doesNotMatch(String(await evaluate(preview + ".textContent")), /小计.{0,5}200\.00/);
        assert.equal(await evaluate(control("本次价格条件说明") + ".required"), true);
      }
      await set("成交单价", "17.09");
      await set("内部调价原因", "INTERNAL_ONLY_REASON");
      await set("对客调价说明", "本次服务价格说明");
      await set("本次价格条件说明", "窗口内适用");
      const publicPrice = String(await evaluate(preview + ".textContent"));
      for (const text of ["100.00 CNY", "17.09 CNY", "34.18 CNY", "本次服务价格说明", "窗口内适用"])
        assert.ok(publicPrice.includes(text), text);
      if (!f.fixed)
        assert.ok(
          publicPrice.includes("需核对实际服务时间"),
          "the public preview contains the original from-price conditions as well as this agreement",
        );
      assert.doesNotMatch(publicPrice, /INTERNAL_ONLY_REASON|预计成本/);
      await set("成交单价", "");
      await evaluate(control("成交单价") + ".focus()");
      await send("Input.insertText", { text: "1000000.001" });
      const pasted = await evaluate(control("成交单价") + ".value");
      const oversizedPreview = String(await evaluate(preview + ".textContent")).includes(
        "2000000.00 CNY",
      );
      await set("成交单价", "0.001");
      assert.doesNotMatch(
        String(await evaluate(preview + ".textContent")),
        /小计.{0,5}[0-9]+\.[0-9]{2}/,
      );
      await set("成交单价", "0");
      assert.match(String(await evaluate(preview + ".textContent")), /小计.{0,5}0\.00 CNY/);
      await set("执行方", String(f.capability));
      const costButton = button(row, "核验可用成本版本");
      if (f.fixed) {
        assert.ok(await evaluate("!!" + costButton), "B13g manager has a bound cost lookup");
        const privatePanel = row + ".querySelector('[aria-label=主管预计成本]')";
        await evaluate(costButton + ".focus()");
        for (const type of ["keyDown", "keyUp"])
          await send("Input.dispatchKeyEvent", {
            type,
            key: "Enter",
            code: "Enter",
            windowsVirtualKeyCode: 13,
            ...(type === "keyDown" ? { text: "\r" } : {}),
          });
        await wait("!!" + control("成本版本") + "?.options[1]");
        assert.equal(await evaluate(control("成本版本") + ".value"), "");
        assert.match(String(await evaluate(privatePanel + ".textContent")), /成本待核对/);
        await set("成本版本", String(f.costID));
        const extended = ((2 * f.amount) / 100).toFixed(2) + " CNY";
        assert.ok(String(await evaluate(privatePanel + ".textContent")).includes(extended));
        assert.ok(!String(await evaluate(preview + ".textContent")).includes(extended));
        const calls = (await evaluate(
          "window.pricingReads.filter(r=>r[0].includes('cost-options'))",
        )) as string[][];
        assert.deepEqual(calls[0].slice(1, 3), ["GET", String(f.team)]);
        assert.match(calls[0][3], /^[0-9a-f]{64}$/);
        if (f.mutate) {
          const second = rows + "[1]";
          const costB = button(second, "核验可用成本版本");
          const refreshB = async () => {
            await evaluate(button(second, "查询可用价格与执行方") + ".click()");
            await wait("!!" + control("目录价格", second));
          };
          await refreshB();
          await set("目录价格", priceID, second);
          await set("执行方", String(f.capability), second);
          await f.mutate("overlap");
          await evaluate(costB + ".click()");
          await wait(second + ".innerText.includes('成本核验未完成')");
          assert.ok(!String(await evaluate(privatePanel + ".textContent")).includes(extended));
          await f.mutate("restoreCost");
          await evaluate(costB + ".click()");
          await wait("!!" + control("成本版本", second) + "?.options[1]");
          const recovered = await evaluate(control("成本版本") + ".value");
          await f.mutate("revise");
          const changedStatus = await evaluate(
            "fetch(...window.latestCostRequest).then(r=>r.status)",
          );
          await refreshB();
          const obsolete = !!(await evaluate("!!" + privatePanel));
          await f.mutate("restoreCapability");
          assert.deepEqual(
            { pasted, oversizedPreview, recovered, changedStatus, obsolete },
            {
              pasted: "1000000.001",
              oversizedPreview: false,
              recovered: String(f.costID),
              changedStatus: 409,
              obsolete: false,
            },
            "B13g native paste, transient cost selection recovery and original capability semantics",
          );
          await evaluate(button(row, "查询可用价格与执行方") + ".click()");
          await wait("!!" + control("目录价格"));
          await set("目录价格", priceID);
          await set("执行方", String(f.capability));
        }
        await evaluate("window.holdPriceCost=true;" + costButton + ".click()");
        await wait("typeof window.releasePriceCost==='function'");
        await set("执行方", "");
        await set("执行方", String(f.capability));
        await evaluate("window.releasePriceCost()");
        await evaluate("new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)))");
        assert.ok(!String(await evaluate(privatePanel + ".textContent")).includes(extended));
        assert.equal(await evaluate("!!" + control("成本版本") + "?.options[1]"), false);
        if (width === 1440 && f.changedIdentity) {
          await set("执行方式", "professional-coordination");
          await evaluate(button(row, "查询可用价格与执行方") + ".click()");
          await wait("!!" + control("目录价格"));
          await set("目录价格", priceID);
          await set("执行方", String(f.capability));
          await evaluate(costButton + ".click()");
          await wait(privatePanel + ".textContent.includes('没有可用成本版本')");
          assert.ok(!String(await evaluate(privatePanel + ".textContent")).includes(extended));
          assert.equal(await evaluate("!!" + control("成本版本")), false);
          await send("Network.setExtraHTTPHeaders", { headers: f.changedIdentity });
          await evaluate(costButton + ".click()");
          await wait("document.body.innerText.includes('登录身份已失效')");
          assert.equal(
            await evaluate("!!document.querySelector('[aria-label=主管预计成本]')"),
            false,
          );
        }
        if (width === 390 && f.replacePrice) {
          await f.replacePrice();
          assert.equal(await evaluate("fetch(...window.latestCostRequest).then(r=>r.status)"), 409);
          const second = rows + "[1]";
          await evaluate(button(second, "查询可用价格与执行方") + ".click()");
          await wait("!!" + control("目录价格", second));
          assert.equal(
            await evaluate("!!" + preview),
            false,
            "a sibling retires the replaced price and its draft",
          );
        }
      } else {
        assert.equal(await evaluate("!!" + costButton), false);
        assert.equal(
          await evaluate("window.pricingReads.some(r=>r[0].includes('cost-options'))"),
          false,
        );
      }
      assert.equal(await evaluate("window.pricingReads.every(r=>r[1]==='GET')"), true);
      assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
    });
  }
  console.log(
    f.fixed
      ? "PASS B13g manager explicit cost, private subtotal, capability A-B-A, sibling price retirement and fixed-price editing at 1440/390"
      : "PASS B13g from price requires explicit final amount and conditions, public preview and operator has no private cost request at 1440/390",
  );
}
