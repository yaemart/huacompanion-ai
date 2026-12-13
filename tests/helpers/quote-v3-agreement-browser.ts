import assert from "node:assert/strict";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { acceptanceBase } from "./customer-acceptance-server";

export async function staffAgreementBrowser(
  caseID: number,
  headers: Record<string, string>,
  subjects: { provider: number; staff: number; foreignStaff: number; capability: number },
  collection: (enabled: boolean) => Promise<void>,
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
      const el = "document.querySelector('[aria-label=另存报价新版]')";
      const button = (label: string) =>
        `[...${el}.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)})`;
      const row1 = `[...${el}.querySelectorAll('fieldset')].find(f=>f.firstElementChild?.textContent==='费用 1')`;
      const field = (label: string) =>
        `[...${row1}.querySelectorAll('label')].find(l=>l.firstChild.textContent.trim()===${JSON.stringify(label)})?.control`;
      const wait = (expr: string) => until(async () => (await evaluate(expr)) === true);
      await wait(`!!${el} && ${button("另存新版")}?.disabled===false`);
      await evaluate(button("另存新版") + ".click()");
      const set = async (label: string, value: string) => {
        await evaluate(`(()=>{const e=${field(label)};Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(value)});
          e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`);
      };
      const panel = `${row1}.querySelector('details[data-quote-agreement]')`;
      let editing = false;
      const lookup = async () => {
        await evaluate(button("查询可用价格与执行方") + ".click()");
        await wait("!!" + field("执行方"));
        await set("执行方", String(subjects.capability));
        if (editing && !(await evaluate(panel + ".open")))
          await evaluate(panel + ".querySelector('summary').click()");
      };
      await lookup();
      assert.equal(
        await evaluate("!!" + panel),
        true,
        "B13f offers line responsibilities and payment preparation",
      );
      await evaluate(panel + ".querySelector('summary').focus()");
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
          ...(type === "keyDown" ? { text: "\r" } : {}),
        });
      await wait(panel + ".open");
      editing = true;
      const method = "收款安排";
      const methods = field(method) + ".options";
      assert.equal(
        await evaluate(`[...${methods}].some(o=>o.value==='hua-collects-for-third-party')`),
        false,
      );
      assert.equal(await evaluate(field(method) + ".value"), "");
      const provider = "provider:" + subjects.provider;
      const staff = "staff:" + subjects.staff;
      const choices = (label: string) =>
        evaluate(`[...${field(label)}.options].map(o=>o.value)`) as Promise<string[]>;
      assert.ok(!(await choices("承接方主体")).includes("staff:" + subjects.foreignStaff));
      await set("承接方主体", "manual");
      await set("承接方手填名称", "示例承接机构");
      await set("承接方对客职责", "准备材料");
      await set("承接方内部依据", "ONLY_INTERNAL_BASIS");
      await set("签约方主体", provider);
      await set("售后方主体", staff);
      await set("执行方对客职责", "执行约定动作");
      await set("执行方内部依据", "EXECUTION_PRIVATE");
      await set("华伴承诺对客职责", "协调联系");
      await set("华伴承诺限制", "不保证第三方结果");
      await set(method, "pay-third-party");
      assert.ok((await choices("收款方主体")).includes(provider));
      assert.ok(!(await choices("收款方主体")).includes("manual"));
      assert.ok(!(await choices("收款方主体")).includes("company"));
      await set("收款方主体", provider);
      await set("第三方费用说明", "客户另行支付");
      await set("押金说明", "另行核实押金");
      await set(method, "pay-hua");
      assert.deepEqual(await choices("收款方主体"), ["", "company"]);
      assert.equal(await evaluate(field("收款方主体") + ".value"), "");
      await collection(true);
      await lookup();
      await set(method, "hua-collects-for-third-party");
      await set("收款方主体", "company");
      await set("代收受益方主体", provider);
      await set("代收受益方对客职责", "收取第三方费用");
      await set("代收内部原因", "ONLY_INTERNAL_REASON");
      await set("对客代收说明", "华伴代已选服务商收取");
      const preview = row1 + ".querySelector('[aria-label=本行对客预览]')";
      const shown = String(await evaluate(preview + ".textContent"));
      for (const t of [
        "执行约定动作",
        "准备材料",
        "示例承接机构",
        "协调联系",
        "不保证第三方结果",
        "客户另行支付",
        "另行核实押金",
        "收取第三方费用",
        "华伴代已选服务商收取",
      ])
        assert.ok(shown.includes(t), t);
      assert.doesNotMatch(shown, /ONLY_INTERNAL|EXECUTION_PRIVATE|basisRef/);
      assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
      const row2 = `[...${el}.querySelectorAll('fieldset')].find(f=>f.firstElementChild?.textContent==='费用 2')`;
      const secondLookup = `[...${row2}.querySelectorAll('button')].find(b=>b.textContent.trim()==='查询可用价格与执行方')`;
      await collection(false);
      await evaluate(secondLookup + ".click()");
      await wait("!!" + row2 + ".querySelector('[data-quote-agreement]')");
      assert.equal(
        await evaluate(field(method) + ".value"),
        "",
        "B13f a fresh closed collection policy also retires the already edited sibling",
      );
      await lookup();
      assert.equal(await evaluate(field(method) + ".value"), "");
      assert.equal(await evaluate("!!" + field("对客代收说明")), false);
      assert.doesNotMatch(String(await evaluate(preview + ".textContent")), /华伴代已选服务商收取/);
      assert.equal(await evaluate(field("承接方内部依据") + ".value"), "ONLY_INTERNAL_BASIS");
      await collection(true);
      await lookup();
      await set(method, "hua-collects-for-third-party");
      assert.equal(await evaluate(field("代收内部原因") + ".value"), "");
      assert.equal(await evaluate(field("代收受益方主体") + ".value"), "");
      await evaluate(`(()=>{
        const request=window.fetch;
        window.fetch=async(url,init)=>{
          const response=await request(url,init);
          if(window.holdDirectory && String(url).includes('resource=options')){
            window.holdDirectory=false;
            await new Promise(resolve=>{window.releaseDirectory=resolve});
          }
          return response;
        };
        window.holdDirectory=true;
      })()`);
      await evaluate(secondLookup + ".click()");
      await wait("typeof window.releaseDirectory==='function'");
      await collection(false);
      await lookup();
      await evaluate("window.releaseDirectory()");
      await wait("!!" + row2 + ".querySelector('[data-quote-agreement]')");
      assert.equal(await evaluate(field(method) + ".value"), "");
      assert.equal(
        await evaluate(
          row2 + ".querySelector('option[value=hua-collects-for-third-party]')===null",
        ),
        true,
        "late successful directory read cannot restore collection",
      );
      const alternate = String(
        await evaluate(
          `[...${field("执行方")}.options].find(o=>o.value && Number(o.value)!==${subjects.capability}).value`,
        ),
      );
      await set("执行方", alternate);
      assert.equal(await evaluate(field("执行方内部依据") + ".value"), "");
      assert.equal(await evaluate(field("承接方内部依据") + ".value"), "ONLY_INTERNAL_BASIS");
    });
  }
  console.log(
    "PASS B13f 1440/390 six responsibilities, separate internal evidence and public preview, payment and collection revalidation, zero quote writes",
  );
}
