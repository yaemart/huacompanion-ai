import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { beginAccessDraft } from "../../src/components/customer/access-draft";
import { accessRecoveryKey } from "../../src/components/customer/access-recovery";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { acceptanceBase } from "./customer-acceptance-server";

export async function staffFrozenBrowser(
  caseID: number,
  actorID: number,
  title: string,
  operator: Record<string, string>,
  manager: Record<string, string>,
  previousCaseID: number,
  customerID: number,
  setCaseAccess: (allowed: boolean) => Promise<void>,
) {
  const path = "/business-center?id=" + caseID;
  await entryBrowserDriver(async ({ send, evaluate, until }) => {
    const text = async () => String(await evaluate("document.body?.innerText ?? ''"));
    const open = async (width: number) => {
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 900,
        mobile: false,
        deviceScaleFactor: 1,
      });
      await send("Page.navigate", { url: acceptanceBase + path });
      await until(async () => {
        const page = await text();
        return page.includes(title) || page.includes("请联系主管");
      });
      assert.ok((await text()).includes(title), "business desk shows the actual frozen quote");
    };
    await send("Network.setExtraHTTPHeaders", { headers: operator });
    for (const width of [1440, 390]) {
      await open(width);
      const summary = "document.querySelector('article[id^=quote-] summary')";
      await evaluate(summary + ".focus()");
      assert.equal(await evaluate("document.activeElement === " + summary), true);
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
          ...(type === "keyDown" ? { text: "\r" } : {}),
        });
      await until(async () => (await text()).includes("华伴承诺")).catch(async () => {
        throw Error(
          "Keyboard disclosure " +
            width +
            ": " +
            JSON.stringify(
              await evaluate(
                "({ active: document.activeElement?.tagName, opened: document.querySelector('article details')?.open, text: document.body.innerText.slice(0,700) })",
              ),
            ),
        );
      });
      const body = await text();
      for (const label of [
        "执行方",
        "承接方",
        "签约方",
        "收款方",
        "售后方",
        "来源价格版本",
        "第三方费用",
        "押金",
      ])
        assert.ok(body.includes(label), label);
      assert.doesNotMatch(
        body,
        /私人审核依据|COST_ONLY_SECRET|PRIVATE_PARTY_BASIS|保存新版本草稿|发出报价/,
      );
      assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
      await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab" });
      await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab" });
      assert.equal(await evaluate("document.activeElement !== " + summary), true);
    }
    const target = { kind: "service-case" as const, id: previousCaseID };
    const pending = beginAccessDraft(
      actorID,
      customerID,
      target,
      {
        action: "grant",
        expectedActorID: actorID,
        customerID,
        target,
        capability: "view",
        expected: { view: 0, confirm: 0 },
        origin: { kind: "independent" },
        reason: "Fictional original request",
        evidence: "Private pending basis",
      },
      randomUUID(),
    );
    const slot = JSON.stringify(accessRecoveryKey);
    const saved = JSON.stringify(pending);
    await evaluate("sessionStorage.setItem(" + slot + "," + JSON.stringify(saved) + ")");
    await send("Page.navigate", { url: acceptanceBase + path });
    await until(async () => (await text()).includes("恢复记录与当前目标不符"));
    await until(async () => (await text()).includes(title)).catch(() => {
      throw Error("Pending grant for another case must permit verified read of the current quote");
    });
    assert.equal(await evaluate("sessionStorage.getItem(" + slot + ")"), saved);
    assert.doesNotMatch(await text(), /Private pending basis|保存新版本草稿|发出报价/);
    await evaluate(`(() => {
      const storage = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        if (key === ${slot}) throw new Error('Unavailable grant storage');
        return storage.call(this, key);
      };
      window.restoreStorage = () => { Storage.prototype.getItem = storage; };
      window.dispatchEvent(new Event('focus'));
    })()`);
    await until(
      async () =>
        (await text()).includes("无法安全使用本机会话存储") && (await text()).includes(title),
    );
    await evaluate("window.restoreStorage()");
    assert.equal(await evaluate("sessionStorage.getItem(" + slot + ")"), saved);
    await evaluate("sessionStorage.removeItem(" + slot + ")");
    console.log(
      "PASS B13a pending grant for another case retains original bytes and permits authorized frozen read",
    );
    // Delay delivery of an actual authorized response. The next native request uses another employee.
    await evaluate(`(() => {
      const original = window.fetch.bind(window);
      window.fetch = async (url, init) => {
        const result = await original(url, init);
        if (String(url).includes('resource=frozen-quotes') && !window.releaseFrozen) {
          await new Promise(resolve => { window.releaseFrozen = resolve; });
        }
        return result;
      };
      window.dispatchEvent(new Event('focus'));
    })()`);
    await until(async () => (await evaluate("typeof window.releaseFrozen")) === "function");
    await send("Network.setExtraHTTPHeaders", { headers: manager });
    await evaluate(
      "window.dispatchEvent(new Event('blur')); window.dispatchEvent(new Event('focus'))",
    );
    await until(async () => /暂时无法核验|登录身份已失效/.test(await text()));
    assert.match(await text(), /登录身份已失效/, "the old desk withdraws all staff content");
    await evaluate("window.releaseFrozen()");
    await evaluate(
      "new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))",
    );
    assert.ok(!(await text()).includes(title), "late former-actor response stays hidden");
    const url = "/api/business?resource=frozen-quotes&id=" + caseID + "&expectedActorID=" + actorID;
    assert.equal(await evaluate("fetch(" + JSON.stringify(url) + ").then(r => r.status)"), 403);
    await send("Network.setExtraHTTPHeaders", { headers: operator });
    await open(390);
    await setCaseAccess(false);
    await evaluate("window.dispatchEvent(new Event('focus'))");
    await until(async () => (await text()).includes("请先核验当前员工身份与服务单"));
    assert.ok(!(await text()).includes(title), "revocation withdraws the case");
    assert.equal(await evaluate("fetch(" + JSON.stringify(url) + ").then(r => r.status)"), 404);
    await setCaseAccess(true);
    await open(390);
    assert.equal(
      await evaluate("fetch('/api/staff/logout', {method:'POST'}).then(r=>r.status)"),
      200,
    );
    await evaluate("window.dispatchEvent(new Event('focus'))");
    await until(async () => (await text()).includes("登录身份已失效"));
    assert.ok(!(await text()).includes(title), "logout withdraws the case");
    assert.equal(await evaluate("fetch(" + JSON.stringify(url) + ").then(r => r.status)"), 401);
  });
  console.log(
    "PASS B13a native frozen staff desk at 1440/390, keyboard, account switch, late read, case revocation and logout",
  );
}
