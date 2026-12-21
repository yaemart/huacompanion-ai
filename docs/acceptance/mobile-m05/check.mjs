import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { access, readFile } from "node:fs/promises";

const url = new URL("index.html", import.meta.url);
await access(url);
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ channel: "chrome" });
try {
  const page = await browser.newPage({ offline: true });
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  page.on("request", (request) => {
    if (!request.url().startsWith("file:")) errors.push(request.url());
  });
  page.setDefaultTimeout(3000);
  await page.goto(url.href);
  const el = (id) => page.locator("#" + id);
  for (const width of [390, 320, 430, 1440]) {
    await page.setViewportSize({ width, height: 820 });
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth));
  }
  await el("device").selectOption("iPhone Safari");
  await el("version").fill("模拟设备 / 系统 1 / 浏览器 2 / 390");
  await el("sample").fill("T01");
  await el("kind").selectOption("首次使用者");
  await el("actual").fill("模拟完成");
  await el("save").click();
  assert.equal(await page.locator("#records li").count(), 0);
  for (const [result, seconds] of [
    ["独立完成", 4],
    ["提示后完成", 10],
    ["未完成", 30],
    ["未测", 0],
  ]) {
    await el("result").selectOption(result);
    await el("actual").fill("模拟 <b>练习</b>");
    await el("owner").fill("前端");
    if (seconds) await el("seconds").fill(String(seconds));
    await el("save").click();
  }
  assert.equal(await page.locator("#records li").count(), 4);
  assert.equal(await page.locator("#records b").count(), 0);
  await page.reload();
  assert.match(await el("report").innerText(), /2\/3.*独立 1.*中位 7 秒/);
  await el("device").selectOption("Android Chrome");
  await el("version").fill("模拟设备 / 系统 3 / 浏览器 4 / 430");
  await el("sample").fill("T02");
  await el("kind").selectOption("真机走查");
  await el("task").selectOption("原型查单");
  await el("actual").fill("演练完成");
  await el("result").selectOption("独立完成");
  await el("start").click();
  await el("stop").click();
  assert.ok(Number(await el("seconds").inputValue()) >= 1);
  await el("seconds").fill("1");
  await el("save").click();
  assert.equal(await page.locator("#report li").count(), 2);
  await el("actual").fill("模拟完成但未计时");
  await el("result").selectOption("提示后完成");
  await el("save").click();
  assert.match(await el("report").innerText(), /2\/2.*独立 1.*中位 1 秒.*已计时 1/);
  const download = page.waitForEvent("download");
  await el("export").click();
  const data = JSON.parse(await readFile(await (await download).path(), "utf8"));
  assert.equal(data.records.length, 6);
  assert.equal(data.records[3].seconds, null);
  assert.equal(data.records[5].seconds, null);
  assert.equal(data.records[4].scope, "M01 原型");
  assert.deepEqual(errors, []);
  console.log(
    "PASS offline observer, four widths, timer, grouping, medians, safe text, persistence and export",
  );
} finally {
  await browser.close();
}
