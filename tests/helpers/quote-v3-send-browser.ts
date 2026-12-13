import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { acceptanceBase } from "./customer-acceptance-server";
import { staffQuoteSlot } from "../../src/components/business/quote-v3/recovery";

type Target = {
  actor: number;
  caseID: number;
  team: number;
  quote: number;
  updatedAt: string;
  revision: number;
  expiresAt: string;
  headers: Record<string, string>;
  fingerprint: () => Promise<unknown>;
};
export async function staffSendBrowser(
  f: Target,
  scenario:
    | { pause: (paused: boolean) => Promise<void> }
    | { restart: () => Promise<void>; previous: number; first: number },
) {
  const lost = "restart" in scenario;
  const width = lost ? 1440 : 390;
  let transmitted = "";
  await entryBrowserDriver(async ({ send, evaluate, until }) => {
    await send("Network.setExtraHTTPHeaders", { headers: f.headers });
    await send("Emulation.setDeviceMetricsOverride", {
      width,
      height: 900,
      mobile: false,
      deviceScaleFactor: 1,
    });
    const url = acceptanceBase + "/business-center?id=" + f.caseID;
    const article = "document.getElementById('quote-" + f.quote + "')";
    const button = `[...(${article}?.querySelectorAll('button') ?? [])].find(b=>b.textContent.trim()==='发出此版本')`;
    const slot = "sessionStorage.getItem(" + JSON.stringify(staffQuoteSlot) + ")";
    const wait = (expr: string) => until(async () => (await evaluate(expr)) === true);
    async function open() {
      await send("Page.navigate", { url });
      await wait("!!" + article);
      assert.equal(
        await evaluate("!!" + button),
        true,
        "approved frozen draft offers the staff send action",
      );
      await wait(button + "?.disabled===false");
      await evaluate(`(() => {const native=window.fetch.bind(window); window.sentBodies=[];
        window.fetch=(url,init)=>{if(String(url)==='/api/business/quotes-v3' && init?.method==='POST')
          window.sentBodies.push([init.body, new Headers(init.headers).get('X-Quote-Team')]);
          return native(url,init);};})()`);
    }
    await open();
    assert.equal(await evaluate("document.documentElement.scrollWidth <= innerWidth"), true);
    const before = await f.fingerprint();
    let rejectedKey: string | undefined;
    if (!lost) {
      await evaluate("Date.now=()=>" + Date.parse(f.expiresAt) + ";" + button + ".click()");
      await wait(article + ".innerText.includes('已过期')");
      assert.deepEqual(await evaluate("window.sentBodies"), []);
      assert.deepEqual(await f.fingerprint(), before);
      await open();
      await scenario.pause(true);
      const paused = await f.fingerprint();
      await evaluate("(()=>{const b=" + button + ";b.click();b.click()})()");
      await wait("document.body.innerText.includes('本次未发出')");
      await wait(button + "?.disabled===false");
      const rejected = (await evaluate("window.sentBodies")) as string[][];
      assert.equal(rejected.length, 1, "double-click on a rejected send issues only one command");
      rejectedKey = JSON.parse(rejected[0][0]).operationKey;
      assert.equal(await evaluate(slot), null);
      assert.deepEqual(await f.fingerprint(), paused);
      await scenario.pause(false);
      await evaluate("window.sentBodies=[]");
    } else {
      const firstArticle = "document.getElementById('quote-" + scenario.first + "')";
      const firstButton = `[...${firstArticle}.querySelectorAll('button')].find(b=>b.textContent.trim()==='发出此版本')`;
      await evaluate(firstButton + ".click()");
      await wait(firstArticle + "?.innerText.includes('发出时间')===true");
      assert.match(
        String(await evaluate(firstArticle + ".querySelector('[role=status]')?.textContent")),
        /第 [0-9]+ 版.*已取得发送回执/,
      );
      assert.equal(await evaluate(article + ".innerText.includes('已取得发送回执')"), false);
      await wait(button + "?.disabled===false");
      await evaluate("window.sentBodies=[]");
      assert.ok(String(await evaluate(article + ".innerText")).includes("替代"));
      writeFileSync(
        ".local/d4c-drop-response.json",
        JSON.stringify({ path: "/api/business/quotes-v3" }),
        { mode: 0o600 },
      );
    }
    await evaluate(button + ".focus()");
    for (const type of ["keyDown", "keyUp"])
      await send("Input.dispatchKeyEvent", {
        type,
        key: "Enter",
        code: "Enter",
        windowsVirtualKeyCode: 13,
        ...(type === "keyDown" ? { text: "\r" } : {}),
      });
    if (lost) await wait("JSON.parse(" + slot + ")?.state==='unknown'");
    else await wait(article + "?.innerText.includes('发出时间')===true");
    const requests = (await evaluate("window.sentBodies")) as string[][];
    assert.equal(requests.length, 1);
    const [body, team] = requests[0];
    assert.equal(team, String(f.team));
    const { operationKey, ...fields } = JSON.parse(body);
    assert.match(operationKey, /^[a-f0-9-]{36}$/);
    assert.notEqual(operationKey, rejectedKey);
    assert.deepEqual(fields, {
      protocol: "quote-v3",
      action: "send",
      expectedActorID: f.actor,
      caseID: f.caseID,
      expectedCaseRevision: f.revision,
      quote: f.quote,
      expectedQuoteUpdatedAt: f.updatedAt,
    });
    transmitted = body;
    if (lost) {
      assert.equal(
        await evaluate("document.body.innerText.includes('已取得发送回执')"),
        false,
        "the first quote's success notice must clear while the second send is unknown",
      );
      const r = JSON.parse(String(await evaluate(slot)));
      assert.equal(r.body, body);
      assert.equal(r.operationKey, operationKey);
      const committed = await f.fingerprint();
      await scenario.restart();
      await send("Page.navigate", { url });
      const panel = "document.querySelector('[aria-label=恢复未决报价]')";
      await wait(panel + "?.querySelector('textarea')?.value===" + JSON.stringify(body));
      await evaluate(
        "[..." +
          panel +
          ".querySelectorAll('button')].find(b=>b.textContent==='按原键重试报价').click()",
      );
      await wait(slot + "===null && " + article + "?.innerText.includes('发出时间')===true");
      assert.deepEqual(await f.fingerprint(), committed);
      assert.ok(
        String(
          await evaluate("document.getElementById('quote-" + scenario.previous + "').innerText"),
        ).includes("已被新版替代"),
      );
    }
    assert.equal(await evaluate(slot), null);
    assert.equal(await evaluate("!!" + button), false);
  });
  console.log(
    "PASS B13j " +
      (lost
        ? "1440 original send receipt after restart, accepted version superseded without duplicate writes"
        : "390 native send, expiry and original capability conflict, correction and one write"),
  );
  return transmitted;
}

export async function pausedSendBrowser(
  caseID: number,
  quote: number,
  headers: Record<string, string>,
) {
  await entryBrowserDriver(async ({ send, evaluate, until }) => {
    await send("Network.setExtraHTTPHeaders", { headers });
    await send("Page.navigate", { url: acceptanceBase + "/business-center?id=" + caseID });
    const article = "document.getElementById('quote-" + quote + "')";
    await until(async () => !!(await evaluate("!!" + article)));
    const disabled =
      await evaluate(`(() => {const b=[...${article}.querySelectorAll('button')].find(b=>b.textContent.trim()==='发出此版本');
      return !!b?.disabled && !!document.getElementById(b.getAttribute('aria-describedby'))?.textContent.includes('服务单阶段');})()`);
    assert.equal(disabled, true, "a paused case explains why its approved draft cannot be sent");
  });
}
