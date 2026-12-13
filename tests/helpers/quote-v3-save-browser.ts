import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { acceptanceBase } from "./customer-acceptance-server";
import { staffQuoteSlot } from "../../src/components/business/quote-v3/recovery";

export async function staffSaveBrowser(f: {
  caseID: number;
  headers: Record<string, string>;
  capability: number;
  width: number;
  costID?: number;
  restart: () => Promise<void>;
  revise: (changed: boolean) => Promise<void>;
  replaceCost: () => Promise<number>;
  fingerprint: () => Promise<unknown>;
  rejectChanged: (body: string) => Promise<void>;
}) {
  const title = "B13h complete contract " + f.width;
  let original = "";
  await entryBrowserDriver(async ({ send, evaluate, until }) => {
    await send("Network.setExtraHTTPHeaders", { headers: f.headers });
    await send("Emulation.setDeviceMetricsOverride", {
      width: f.width,
      height: 900,
      mobile: false,
      deviceScaleFactor: 1,
    });
    const url = acceptanceBase + "/business-center?id=" + f.caseID;
    await send("Page.navigate", { url });
    const desk = "document.querySelector('[aria-label=另存报价新版]')";
    const rows = `[...${desk}.querySelectorAll('fieldset')].filter(f=>/^费用 [0-9]+$/.test(f.firstElementChild?.textContent))`;
    const button = (root: string, name: string) =>
      `[...${root}.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(name)})`;
    const field = (root: string, label: string) =>
      `[...${root}.querySelectorAll('label')].find(l=>l.firstChild.textContent.trim()===${JSON.stringify(label)})?.control`;
    const wait = (e: string) => until(async () => (await evaluate(e)) === true);
    const set = async (root: string, label: string, value: string) => {
      await evaluate(`(()=>{const e=${field(root, label)};
        Object.getOwnPropertyDescriptor(Object.getPrototypeOf(e),'value').set.call(e,${JSON.stringify(value)});
        e.dispatchEvent(new Event(e.tagName==='SELECT'?'change':'input',{bubbles:true}));})()`);
    };
    await wait(`!!${desk} && ${button(desk, "另存新版")}?.disabled===false`);
    await evaluate(button(desk, "另存新版") + ".click()");
    const save = button(desk, "保存新版报价");
    assert.equal(
      await evaluate("!!" + save),
      true,
      "B13h offers the complete-contract save action",
    );
    const before = await f.fingerprint();
    await evaluate(`(()=>{const request=window.fetch; window.saveReads=[];
      window.fetch=(url,init)=>{if(String(url).includes('/api/business/quotes-v3') && init?.method==='POST') window.saveReads.push([String(url),init.body]);
      return request(url,init);};})()`);
    await evaluate(save + ".click()");
    assert.equal(await evaluate("window.saveReads.length"), 0);
    await set(desk, "新版报价标题", title);
    await set(desk, "新版条款来源说明", "本次逐行核对");
    const count = Number(await evaluate(rows + ".length"));
    assert.ok(count >= 1);
    for (let n = 0; n < count; n++) {
      const row = rows + "[" + n + "]";
      await evaluate(button(row, "查询可用价格与执行方") + ".click()");
      await wait("!!" + field(row, "目录价格"));
      await set(
        row,
        "目录价格",
        String(await evaluate(field(row, "目录价格") + ".options[1].value")),
      );
      await set(row, "执行方", String(f.capability));
      await set(row, "成交单价", n === 0 ? "17.09" : "0");
      await set(row, "对客调价说明", "本次成交说明");
      await set(row, "内部调价原因", "INTERNAL_SAVE_REASON");
      await set(row, "本次价格条件说明", "此次服务窗口");
      await evaluate(row + ".querySelector('details[data-quote-agreement] summary').click()");
      await set(row, "收款安排", "pay-hua");
      for (const label of ["承接方", "签约方", "收款方", "售后方"])
        await set(row, label + "主体", "company");
      for (const label of ["执行方", "承接方", "签约方", "收款方", "售后方", "华伴承诺"]) {
        await set(row, label + "对客职责", label + "本次职责");
        await set(row, label + "内部依据", "PRIVATE_BASIS");
      }
      await set(row, "华伴承诺限制", "本次服务范围内");
      await set(row, "第三方费用说明", "第三方费用另计");
      if (n === 0) {
        await evaluate(save + ".click()");
        assert.equal(
          await evaluate("window.saveReads.length"),
          0,
          "incomplete payment terms cannot be inspected or saved",
        );
      }
      await set(row, "押金说明", "押金另计");
      if (f.costID && n === 0) {
        await evaluate(button(row, "核验可用成本版本") + ".click()");
        await wait("!!" + field(row, "成本版本") + "?.options[1]");
        await set(row, "成本版本", String(f.costID));
      }
    }
    assert.deepEqual(await f.fingerprint(), before);
    let rejectedKey: string | undefined;
    let finalCost = f.costID;
    if (f.costID) {
      await f.revise(true);
      const changed = await f.fingerprint();
      await evaluate(save + ".click();" + save + ".click()");
      await wait(
        desk + ".querySelector('[role=alert]')?.textContent.includes('本次未写入')===true",
      );
      const attempts = (await evaluate("window.saveReads")) as string[][];
      assert.equal(attempts.length, 2, "double click inspects and sends only the original once");
      rejectedKey = JSON.parse(attempts[1][1]).operationKey;
      assert.deepEqual(await f.fingerprint(), changed);
      assert.equal(await evaluate(field(desk, "新版报价标题") + ".value"), title);
      assert.equal(
        await evaluate(field(rows + "[0]", "成本版本") + "?.value"),
        undefined,
        "unverified cost is hidden",
      );
      await f.revise(false);
      await evaluate(button(rows + "[0]", "核验可用成本版本") + ".click()");
      await wait("!!" + field(rows + "[0]", "成本版本") + "?.options[1]");
      assert.equal(
        await evaluate(field(rows + "[0]", "成本版本") + ".value"),
        String(f.costID),
        "confirmed original cost survives the rejected save",
      );
      const row = rows + "[0]";
      finalCost = await f.replaceCost();
      await evaluate(button(row, "核验可用成本版本") + ".click()");
      await wait(
        field(row, "成本版本") + `?.options[1]?.value===${JSON.stringify(String(finalCost))}`,
      );
      const replacementRequiresChoice = !!(await evaluate("!!" + button(row, "改为成本未知")));
      if (replacementRequiresChoice) {
        await evaluate(save + ".click()");
        assert.equal(
          await evaluate("window.saveReads.length"),
          2,
          "a replacement cost remains undecided",
        );
      }
      await set(row, "成本版本", String(finalCost));
      await f.revise(true);
      for (let i = 0; i < count; i++) {
        const affected = rows + "[" + i + "]";
        await evaluate(button(affected, "查询可用价格与执行方") + ".click()");
        await wait("!!" + field(affected, "目录价格"));
        await set(affected, "执行方", String(f.capability));
        await set(affected, "执行方对客职责", "执行方本次职责");
        await set(affected, "执行方内部依据", "PRIVATE_BASIS");
      }
      const refreshedRequiresChoice = !!(await evaluate("!!" + button(row, "改为成本未知")));
      assert.deepEqual(
        { replacementRequiresChoice, refreshedRequiresChoice },
        { replacementRequiresChoice: true, refreshedRequiresChoice: true },
        "a prior chosen cost requires an explicit decision across replacement and catalog refresh",
      );
      await evaluate(save + ".click()");
      assert.equal(
        await evaluate("window.saveReads.length"),
        2,
        "changed catalog cannot silently turn the chosen cost into unknown",
      );
      await evaluate(button(row, "改为成本未知") + ".click()");
      assert.equal(await evaluate("!!" + button(row, "改为成本未知")), false);
      await evaluate(button(row, "核验可用成本版本") + ".click()");
      await wait("!!" + field(row, "成本版本") + "?.options[1]");
      await set(row, "成本版本", String(finalCost));
      await evaluate("window.saveReads=[]");
    }
    if (f.costID)
      writeFileSync(
        ".local/d4c-drop-response.json",
        JSON.stringify({ path: "/api/business/quotes-v3" }),
        { mode: 0o600 },
      );
    await evaluate(save + ".focus()");
    for (const type of ["keyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", {
        type,
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        ...(type === "keyDown" ? { text: "\r" } : {}),
      });
    const slot = "sessionStorage.getItem(" + JSON.stringify(staffQuoteSlot) + ")";
    const article = `[...document.querySelectorAll('article')].find(a=>a.querySelector('h2')?.textContent===${JSON.stringify(title)})`;
    if (f.costID) {
      const status = desk + "?.querySelector('[role=alert]')?.textContent";
      await wait(`JSON.parse(${slot})?.state==='unknown' || !!${status}`);
      assert.equal(
        await evaluate(`JSON.parse(${slot})?.state`),
        "unknown",
        String(await evaluate(status)),
      );

      const record = JSON.parse(String(await evaluate(slot)));
      const posts = (await evaluate("window.saveReads")) as string[][];
      assert.deepEqual(
        posts.map((p) => p[1]),
        [record.body, record.body],
      );
      const body = JSON.parse(record.body);
      assert.equal(record.operationKey, body.operationKey);
      assert.notEqual(record.operationKey, rejectedKey);
      assert.ok(body.source.baseQuoteID && body.source.sourceUpdatedAt);
      assert.equal(body.quote.lines.length, count);
      assert.equal(body.quote.lines[0].costVersionID, finalCost);
      assert.equal(body.quote.lines[0].adjustment.unitMinor, 1709);
      assert.doesNotMatch(record.body, /unitCostMinor|definitionDigest/);
      const committed = await f.fingerprint();
      await f.rejectChanged(record.body);
      assert.deepEqual(await f.fingerprint(), committed);
      await f.restart();
      await send("Page.navigate", { url });
      const panel = "document.querySelector('[aria-label=恢复未决报价]')";
      await wait(`!!${panel}?.querySelector('textarea')`);
      assert.equal(await evaluate(panel + ".querySelector('textarea').value"), record.body);
      await evaluate(button(panel, "按原键重试报价") + ".click()");
      await wait(`${slot}===null && !!${article}`);
      assert.deepEqual(await f.fingerprint(), committed);
    } else {
      await wait(`!!${article}`);
      const posts = (await evaluate("window.saveReads")) as string[][];
      assert.equal(posts.length, 2);
      assert.equal(posts[0][1], posts[1][1]);
      assert.doesNotMatch(posts[1][1], /costVersionID/);
      original = posts[1][1];
    }
    assert.equal(await evaluate(slot), null);
    const frozen = String(await evaluate(article + ".textContent"));
    assert.ok(frozen.includes("17.09") && frozen.includes("本次成交说明"));
    assert.doesNotMatch(frozen, /INTERNAL_SAVE_REASON|PRIVATE_BASIS/);
  });
  const scenario = f.costID
    ? "selected private cost and original receipt after response loss and restart"
    : "ordinary staff save with public price and no cost field";
  console.log(`PASS B13h complete editor save at ${f.width}, ${scenario}`);
  return original;
}
