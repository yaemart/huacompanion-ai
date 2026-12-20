import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { access, mkdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const source = new URL("index.html", import.meta.url);
await access(source);
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ channel: "chrome" });
const output = fileURLToPath(new URL("../../../.local/mobile-m01/", import.meta.url));
await mkdir(output, { recursive: true });
const issues = [];
try {
  for (const width of [390, 320, 430, 1440]) {
    const page = await browser.newPage({
      viewport: { width, height: width === 320 ? 640 : 860 },
      offline: true,
    });
    page.setDefaultTimeout(2200);
    page.on("pageerror", (error) => issues.push(error.message));
    page.on("request", (request) => {
      if (!request.url().startsWith("file:")) issues.push(request.url());
    });
    const action = (id) => page.locator(`#phone [data-do="${id}"]`).first();
    const click = async (id) => {
      await action(id).click();
      await fit();
    };
    const fit = async () => {
      const sizes = await page
        .locator("body, #phone, main, nav")
        .evaluateAll((nodes) =>
          nodes.map((n) => [n.id || n.tagName, n.clientWidth, n.scrollWidth]),
        );
      for (const [name, client, scroll] of sizes) {
        assert.ok(client >= scroll - 1, `${name} @${width}: ${scroll} > ${client}`);
      }
    };
    const has = async (value) => assert.match(await page.locator("main").innerText(), value);
    const snap = (view) => page.screenshot({ path: output + width + "-" + view + ".png" });
    await page.goto(source.href);
    await fit();
    await has(/Shanghai/);
    const hero = await page.locator(".hero").boundingBox();
    const cta = await page.locator(".hero button").boundingBox();
    assert.ok(cta.width < hero.width * 0.55, "Leave the skyline clear");
    await snap("en");
    await click("lang");
    await has(/上海/);
    await snap("zh");
    await click("guide");
    await has(/指南/);
    await click("visa");
    await has(/免签查询/);
    await click("back");
    await click("back");
    await click("events");
    await has(/展会/);
    await click("services");
    for (const key of ["license", "rental", "arrival"]) {
      await click(key);
      await click("inquire");
      await page.selectOption("#people", "2");
      await click("lang");
      assert.equal(await page.inputValue("#people"), "2");
      await click("lang");
      await page.selectOption("#people", "3");
      await click("send");
      await has(/模拟/);
      await click("services");
    }
    await click("orders");
    await click("trip");
    await click("quote");
    await snap("quote");
    await click("change");
    await click("handoff");
    await has(/人工/);
    await click("orders");
    await has(/改期/);
    await click("account");
    await click("personal");
    await click("orders");
    await has(/自费租车/);
    await click("account");
    await click("company");
    await click("orders");
    assert.doesNotMatch(await page.locator("main").innerText(), /自费租车|CAR-09/);
    await click("account");
    await click("settings");
    await click("toggle-signed");
    await click("orders");
    await has(/验证身份/);
    assert.equal(await action("trip").count(), 0);
    await click("signin");
    await has(/抵达接待/);
    await click("demo");
    await click("toggle-visa");
    await click("home");
    await click("guide");
    assert.equal(await action("visa").count(), 0);
    await click("demo");
    await click("toggle-ai");
    await click("help");
    await has(/人工/);
    await click("account");
    await click("settings");
    for (const flag of ["staff", "portal", "intake"]) await click("toggle-" + flag);
    assert.equal(await page.locator("nav button").count(), 2);
    await click("services");
    await click("arrival");
    assert.equal(await action("inquire").count(), 0);
    await click("demo");
    await click("reset");
    await click("lang");
    await has(/Shanghai/);
    await click("arrival");
    await click("inquire");
    await page.selectOption("#language", "zh");
    await click("lang");
    await has(/抵达接待/);
    await click("lang");
    assert.equal(await page.inputValue("#language"), "zh");
    await click("send");
    await has(/Enquiry preview/);
    await click("orders");
    await click("receipt-arrival");
    await has(/16 & 17 March/);
    await click("orders");
    await click("trip");
    await click("quote");
    await has(/840/);
    await click("change");
    await has(/18 March/);
    await click("handoff");
    await click("orders");
    await has(/Change requested/);
    await click("account");
    await click("personal");
    await click("orders");
    await has(/Private car rental/);
    assert.doesNotMatch(await page.locator("main").innerText(), /Airport welcome|Cedar Studio/);
    await click("trip");
    assert.equal(await action("quote").count(), 0);
    await click("demo");
    await click("reset");
    await click("help");
    await click("ask");
    await click("handoff");
    await has(/demo|simulated/i);
    if (width > 900) {
      await page.click("aside [data-do=orders]");
      await has(/Airport/);
    }
    await page.close();
    console.log("PASS", width);
  }
  assert.deepEqual(issues, []);
} finally {
  await browser.close();
}
