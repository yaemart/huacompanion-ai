import assert from "node:assert/strict";
import { createRequire } from "node:module";

const base = process.argv.includes("--candidate")
  ? "http://127.0.0.1:3387"
  : "http://127.0.0.1:3384";
const { chromium } = createRequire(import.meta.url)("playwright");
const browser = await chromium.launch({ channel: "chrome" });
const issues = [];
let checked = 0;
try {
  for (const width of [390, 320, 430, 1440]) {
    const phone = width < 750;
    const page = await browser.newPage({
      viewport: { width, height: width === 320 ? 640 : 844 },
      isMobile: phone,
      hasTouch: phone,
      serviceWorkers: "block",
    });
    page.setDefaultTimeout(8000);
    page.setDefaultNavigationTimeout(15000);
    page.on("pageerror", (error) => issues.push(error.message));
    await page.route("**/*", (route) => {
      const request = route.request();
      if (new URL(request.url()).origin === base && request.method() === "GET")
        return route.continue();
      issues.push(request.method() + " " + new URL(request.url()).pathname);
      return route.abort();
    });
    for (const language of ["en", "zh"]) {
      for (const path of [
        "",
        "/services",
        "/services/airport-pickup",
        "/guides",
        "/exhibitions?period=all",
        "/request",
        "/support",
      ]) {
        const target = base + "/" + language + path;
        const response = await page.goto(target, { waitUntil: "networkidle", timeout: 30000 });
        assert.equal(response?.status(), 200, target);
        assert.equal(page.url(), target);
        const fit = async () =>
          assert.equal(
            await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
            0,
            target + " @" + width,
          );
        await fit();
        if (path === "") assert.equal(await page.locator(".mobile-home").isVisible(), phone);
        if (path === "" && phone) {
          await page.locator(".menu-toggle").tap();
          const menu = page.locator("#main-nav.open");
          const ask = menu.locator('a[href="/' + language + '/request"]');
          assert.equal(await ask.count(), 1, "Missing guest enquiry in open menu");
          assert.match(await ask.innerText(), /No account needed|无需登录/);
          await ask.tap({ trial: true });
          const help = menu.locator('a[href="/' + language + '/support"]');
          await help.tap();
          await page.waitForURL("**/" + language + "/support");
          assert.equal(await menu.count(), 0);
          await page.goto(target, { waitUntil: "networkidle" });
          await page.locator(".menu-toggle").tap();
          await ask.tap();
          await page.waitForURL("**/" + language + "/request");
          assert.equal(await menu.count(), 0);
          await page.locator(".form-panel").waitFor();
        }
        if (path === "/services/airport-pickup") {
          await page
            .locator("main h1")
            .first()
            .evaluate((node) => (node.textContent = "LongTitle".repeat(36)));
          await page.locator(".side-card a").first().click({ trial: true });
        }
        if (path === "/exhibitions?period=all")
          await page.locator(".exhibition-filter-disclosure summary").first().click();
        if (path === "/support")
          await page.locator("#current-chat button.button").first().click({ trial: true });
        if (path === "/request" && phone) {
          await page
            .locator(".form-panel :is(label, input, select, textarea, button)")
            .evaluateAll((nodes) => {
              const sizes = nodes.map((node) =>
                Number.parseFloat(window.getComputedStyle(node).fontSize),
              );
              nodes.forEach((node, index) =>
                node.style.setProperty("font-size", sizes[index] * 1.5 + "px", "important"),
              );
            });
          const submit = page.locator(".form-navigation button[type=submit]").first();
          await submit.click();
          await page.waitForFunction(
            () => document.activeElement.getAttribute("aria-describedby") === "category-error",
          );
          assert.equal(await page.locator(".mobile-nav").isVisible(), false);
          await page.locator(".category-grid input").first().check();
          await submit.click();
          await page.waitForFunction(() => {
            const focus = document.activeElement;
            const rect = focus.getBoundingClientRect();
            return (
              focus.id === "city" &&
              rect.top >= 0 &&
              rect.bottom <= window.innerHeight &&
              document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) ===
                focus
            );
          });
          await page.locator("#city").selectOption("Shanghai");
          await submit.click();
          await page.locator("#description").fill("LongText".repeat(175));
          await submit.click({ trial: true });
        }
        await fit();
        checked++;
      }
      console.log("PASS", width, language, checked);
    }
    await page.close();
  }
  assert.deepEqual(issues, []);
  console.log("PASS public layout, long text, enlarged correction and action visibility", checked);
} finally {
  await browser.close();
}
