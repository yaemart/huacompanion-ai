import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
type CDP = { result?: { value?: unknown }; exceptionDetails?: unknown; data?: string };
export async function accessBrowser(
  base: string,
  headers: Record<string, string>,
  caseID: number,
  email: string,
  otherHeaders: Record<string, string>,
) {
  const dir = mkdtempSync(join(tmpdir(), "hua-access-ui-"));
  const executable =
    process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : "/usr/bin/google-chrome";
  const child = spawn(
    executable,
    [
      "--headless=new",
      "--remote-debugging-port=0",
      "--remote-debugging-address=127.0.0.1",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-dev-shm-usage",
      ...(process.platform === "linux" ? ["--no-sandbox"] : []),
      "--user-data-dir=" + dir,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let socket: WebSocket | undefined;
  let snapshot: (() => Promise<string>) | undefined;
  const responses: { path: string; status: number }[] = [];
  const delay = () => new Promise((r) => setTimeout(r, 50));
  async function until(check: () => Promise<boolean>) {
    const deadline = Date.now() + 30000;
    while (!(await check())) {
      assert.ok(Date.now() < deadline, "browser condition timed out");
      await delay();
    }
  }
  try {
    child.on("error", () => {});
    await until(async () => existsSync(join(dir, "DevToolsActivePort")));
    const port = readFileSync(join(dir, "DevToolsActivePort"), "utf8").split("\n")[0];
    const target = await (
      await fetch("http://127.0.0.1:" + port + "/json/new?about:blank", { method: "PUT" })
    ).json();
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise<void>((r, j) => {
      socket!.addEventListener("open", () => r(), { once: true });
      socket!.addEventListener("error", j, { once: true });
    });
    let id = 0;
    const requests = new Map<number, { resolve: (v: CDP) => void; reject: (e: Error) => void }>();
    socket.addEventListener("message", (event) => {
      const data = JSON.parse(String(event.data)),
        pending = requests.get(data.id);
      if (data.method === "Network.responseReceived")
        responses.push({
          path: new URL(data.params.response.url).pathname,
          status: data.params.response.status,
        });
      if (!pending) return;
      requests.delete(data.id);
      if (data.error) pending.reject(Error(data.error.message));
      else pending.resolve(data.result);
    });
    function send(method: string, params: Record<string, unknown> = {}): Promise<CDP> {
      const current = ++id;
      return new Promise((resolve, reject) => {
        requests.set(current, { resolve, reject });
        socket!.send(JSON.stringify({ id: current, method, params }));
      });
    }
    async function evaluate(expression: string) {
      const r = await send("Runtime.evaluate", {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (r.exceptionDetails) throw Error("browser evaluation failed");
      return r.result?.value;
    }
    const text = async () => String(await evaluate("document.body.innerText"));
    snapshot = text;
    const click = (label: string) =>
      evaluate(
        "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===" +
          JSON.stringify(label) +
          ")?.click()",
      );
    await send("Page.enable");
    await send("Network.enable");
    await send("Network.setExtraHTTPHeaders", { headers });
    await send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send("Page.navigate", { url: base + "/business-center?id=" + caseID });
    await until(async () => String(await text()).includes("客户业务授权"));
    assert.equal(
      await evaluate(
        "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='核验客户').disabled",
      ),
      true,
    );
    await evaluate("document.querySelector('input[type=email]').focus()");
    await send("Input.insertText", { text: email });
    await until(
      async () =>
        !(await evaluate(
          "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='核验客户').disabled",
        )),
    );
    await send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Tab",
      code: "Tab",
      windowsVirtualKeyCode: 9,
    });
    assert.equal(await evaluate("document.activeElement.textContent.trim()"), "核验客户");
    await send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Enter",
      code: "Enter",
      text: "\r",
      unmodifiedText: "\r",
      windowsVirtualKeyCode: 13,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
    });
    await until(async () => String(await text()).includes("共 26 条来源"));
    assert.equal(
      await evaluate("document.querySelectorAll('[aria-label=业务授权来源] li').length"),
      25,
    );
    await click("下一页");
    await until(async () => String(await text()).includes("第 2 页"));
    assert.equal(
      await evaluate("document.querySelectorAll('[aria-label=业务授权来源] li').length"),
      1,
    );
    assert.match(await text(), /报价确认/);
    mkdirSync(".local/crm-d1d-staff-ui", { recursive: true });
    for (const width of [1440, 390]) {
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 1000,
        deviceScaleFactor: 1,
        mobile: width === 390,
      });
      await evaluate("document.querySelector('[aria-label=业务授权来源]').scrollIntoView()");
      assert.ok(
        await evaluate("document.documentElement.scrollWidth <= window.innerWidth"),
        "no horizontal overflow at " + width,
      );
      const png = await send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
      });
      writeFileSync(".local/crm-d1d-staff-ui/" + width + ".png", Buffer.from(png.data!, "base64"));
    }
    await send("Network.setExtraHTTPHeaders", { headers: otherHeaders });
    await click("上一页");
    await until(async () => String(await text()).includes("登录身份已变化"));
    assert.equal(await evaluate("document.querySelector('input[type=email]').value"), "");
    assert.doesNotMatch(await text(), /代表证据|共 26 条来源/);
    await send("Network.setExtraHTTPHeaders", { headers });
    await evaluate("document.querySelector('input[type=email]').focus()");
    await send("Input.insertText", { text: email });
    await click("核验客户");
    await until(async () => String(await text()).includes("共 26 条来源"));
    await click("更换客户");
    await until(async () => !String(await text()).includes("代表证据"));
    assert.equal(await evaluate("document.querySelector('input[type=email]').value"), "");
    await send("Network.setExtraHTTPHeaders", { headers: otherHeaders });
    await evaluate("document.querySelector('input[type=email]').focus()");
    await send("Input.insertText", { text: email });
    await click("核验客户");
    await until(async () => String(await text()).includes("登录身份已变化"));
    assert.equal(await evaluate("document.querySelector('input[type=email]').value"), "");
    assert.doesNotMatch(await text(), /代表证据|共 26 条来源/);
    assert.equal(await evaluate("sessionStorage.length"), 0);
    console.log(
      "PASS D3a1 real Chromium 1440/390/keyboard: lookup, 26 sources pagination, clear and switched employee refusal",
    );
  } catch (error) {
    mkdirSync(".local/crm-d1d-staff-ui", { recursive: true });
    writeFileSync(
      ".local/crm-d1d-staff-ui/browser-error.json",
      JSON.stringify({ text: await snapshot?.(), responses }, null, 2),
    );
    throw error;
  } finally {
    socket?.close();
    child.kill("SIGTERM");
    await new Promise<void>((r) => {
      if (child.exitCode !== null) r();
      else {
        child.once("exit", () => r());
        setTimeout(r, 3000);
      }
    });
    if (child.exitCode === null) child.kill("SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  }
}
