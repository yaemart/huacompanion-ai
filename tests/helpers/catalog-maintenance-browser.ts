import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { debuggerPort } from "./browser-readiness";
import { ownedBrowserProfile } from "./browser-profile";

type Reply = { result?: { value?: unknown }; exceptionDetails?: unknown; data?: string };

export async function catalogMaintenanceBrowser(
  base: string,
  headers: Record<string, string>,
  adminHeaders: Record<string, string>,
  adminID: number,
  teamA: number,
  teamB: number,
) {
  const profile = ownedBrowserProfile();
  const dir = profile.directory;
  const executable =
    process.platform === "darwin"
      ? "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
      : "/usr/bin/google-chrome";
  assert.equal(existsSync(executable), true, "Chrome is available for the isolated browser test");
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
      `--user-data-dir=${dir}`,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  const closeBrowser = profile.track(child);
  let socket: WebSocket | undefined;
  const bodies: string[] = [];
  const readUrls: string[] = [];
  const requests = new Map<
    number,
    { resolve: (reply: Reply) => void; reject: (e: Error) => void }
  >();
  let sequence = 0;
  const delay = () => new Promise((resolve) => setTimeout(resolve, 50));
  async function until(check: () => Promise<boolean>) {
    const deadline = Date.now() + 30000;
    while (!(await check())) {
      closeBrowser.assertHealthy();
      if (Date.now() >= deadline) {
        const page = socket?.readyState === 1 ? await text() : "browser WebSocket not connected";
        throw Error(`isolated Chrome condition timed out: ${page}`);
      }
      await delay();
    }
  }
  function send(method: string, params: Record<string, unknown> = {}): Promise<Reply> {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      requests.set(id, { resolve, reject });
      socket!.send(JSON.stringify({ id, method, params }));
    });
  }
  async function evaluate(expression: string) {
    const reply = await send("Runtime.evaluate", {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (reply.exceptionDetails) throw Error("isolated browser evaluation failed");
    return reply.result?.value;
  }
  const text = async () => String(await evaluate("document.body?.innerText ?? ''"));
  const pressEnter = async (label: string) => {
    await evaluate(
      "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===" +
        JSON.stringify(label) +
        ")?.focus()",
    );
    await send("Input.dispatchKeyEvent", {
      type: "keyDown",
      key: "Enter",
      code: "Enter",
      text: "\r",
      windowsVirtualKeyCode: 13,
    });
    await send("Input.dispatchKeyEvent", {
      type: "keyUp",
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
    });
  };
  const replaceInputValue = async (selector: string, value: string) => {
    await evaluate(`(()=>{
      const e=document.querySelector(${JSON.stringify(selector)});
      e.focus();
      e.select();
    })()`);
    await send("Input.insertText", { text: value });
    assert.equal(
      await evaluate(`document.querySelector(${JSON.stringify(selector)}).value`),
      value,
    );
  };

  try {
    let port: number | undefined;
    await until(async () => {
      if (!existsSync(join(dir, "DevToolsActivePort"))) return false;
      port = debuggerPort(readFileSync(join(dir, "DevToolsActivePort"), "utf8"));
      return port !== undefined;
    });
    const target = await (
      await fetch(`http://127.0.0.1:${port}/json/new?about:blank`, { method: "PUT" })
    ).json();
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise<void>((resolve, reject) => {
      socket!.addEventListener("open", () => resolve(), { once: true });
      socket!.addEventListener("error", reject, { once: true });
    });
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (
        message.method === "Network.requestWillBeSent" &&
        new URL(message.params.request.url).pathname === "/api/business/catalog-versions" &&
        message.params.request.method === "GET"
      )
        readUrls.push(message.params.request.url);
      if (
        message.method === "Network.requestWillBeSent" &&
        message.params.request.method === "POST" &&
        new URL(message.params.request.url).pathname === "/api/business/catalog-versions"
      )
        bodies.push(String(message.params.request.postData ?? ""));
      const pending = requests.get(message.id);
      if (!pending) return;
      requests.delete(message.id);
      if (message.error) pending.reject(Error(message.error.message));
      else pending.resolve(message.result);
    });
    await send("Page.enable");
    await send("Network.enable");
    await send("Network.setCacheDisabled", { cacheDisabled: true });
    await send("Network.setExtraHTTPHeaders", { headers });
    await send("Emulation.setDeviceMetricsOverride", {
      width: 1440,
      height: 1000,
      deviceScaleFactor: 1,
      mobile: false,
    });
    await send("Page.navigate", { url: `${base}/business-center/catalog-pricing` });
    await until(async () => (await text()).includes("目录版本维护"));
    await until(async () => !(await text()).includes("目录版本读取失败"));
    assert.equal(
      await evaluate("document.documentElement.scrollWidth <= window.innerWidth"),
      true,
      "no horizontal overflow at desktop width",
    );
    await evaluate("document.querySelector('select[aria-label=版本类型]').focus()");
    await send("Input.dispatchKeyEvent", { type: "keyDown", key: "Tab", code: "Tab" });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: "Tab", code: "Tab" });
    assert.equal(await evaluate("document.activeElement.name"), "productKey");
    await send("Emulation.setDeviceMetricsOverride", {
      width: 390,
      height: 844,
      deviceScaleFactor: 1,
      mobile: true,
    });
    assert.equal(
      await evaluate("document.documentElement.scrollWidth <= window.innerWidth"),
      true,
      "no horizontal overflow at mobile width",
    );
    mkdirSync(".local/catalog-maintenance-browser", { recursive: true });
    const screenshot = await send("Page.captureScreenshot", { format: "png" });
    writeFileSync(
      ".local/catalog-maintenance-browser/390.png",
      Buffer.from(screenshot.data!, "base64"),
      { mode: 0o600 },
    );
    await evaluate(`(()=>{
      const set=(selector,value)=>{const e=document.querySelector(selector);e.value=value;e.dispatchEvent(new Event('change',{bubbles:true}));};
      set('select[name=currency]','USD');
      set('select[name=unit]','per-hour');
      set('textarea[name=reason]','虚构浏览器runner验收草稿');
    })()`);
    mkdirSync(".local/crm-a2", { recursive: true });
    const lostResponseFlag = ".local/crm-a2/drop-catalog-version-response";
    writeFileSync(lostResponseFlag, "drop after commit once", { mode: 0o600 });
    await pressEnter("建立待核实草稿");
    await until(async () => (await text()).includes("按原操作键重试"));
    assert.equal(bodies.length, 1);
    assert.equal(
      existsSync(lostResponseFlag),
      false,
      "server committed and dropped the first response",
    );
    await pressEnter("按原操作键重试");
    await until(async () => (await text()).includes("USD / per-hour"));
    assert.equal(bodies.length, 2);
    assert.equal(
      bodies[0],
      bodies[1],
      "unknown response recovery resends exact body and operation key",
    );
    const sent = JSON.parse(bodies[0]);
    assert.match(sent.command.operationKey, /^[0-9a-f-]{36}$/);
    await evaluate(
      "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='编辑此草稿')?.click()",
    );
    await until(async () => (await text()).includes("修订草稿 #"));
    await evaluate(`(()=>{
      const e=document.querySelector('input[name=baseMinor]');
      const setter=Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set;
      setter.call(e,'9900');
      e.dispatchEvent(new Event('input',{bubbles:true}));
      e.dispatchEvent(new Event('change',{bubbles:true}));
    })()`);
    await evaluate(
      "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='取消修订')?.click()",
    );
    await until(async () => (await text()).includes("建立待核实草稿"));
    assert.deepEqual(
      await evaluate(`(()=>({
        baseMinor:document.querySelector('input[name=baseMinor]').value,
        currency:document.querySelector('select[name=currency]').value,
        reason:document.querySelector('textarea[name=reason]').value,
      }))()`),
      { baseMinor: "", currency: "", reason: "" },
      "canceling draft revision resets uncontrolled inputs before creating a new draft",
    );
    await send("Network.setExtraHTTPHeaders", { headers: adminHeaders });
    await send("Page.navigate", { url: `${base}/business-center/catalog-pricing` });
    await until(async () => (await text()).includes("管理员须明确输入要维护的团队编号"));
    await until(
      async () =>
        (await evaluate(`Object.keys(document.querySelector('input[aria-label="团队 ID"]'))
        .some(key=>key.startsWith('__reactProps$'))`)) === true,
    );
    await replaceInputValue('input[aria-label="团队 ID"]', String(teamA));
    await until(async () =>
      readUrls.some((value) => {
        const url = new URL(value);
        return (
          url.searchParams.get("expectedActorID") === String(adminID) &&
          url.searchParams.get("teamID") === String(teamA)
        );
      }),
    );
    await until(async () => (await text()).includes("CNY / per-action"));
    await evaluate(`(()=>{
      const nativeFetch=window.fetch.bind(window);
      window.__catalogVersionBRequested=false;
      window.fetch=(input,init={})=>{
        const url=new URL(typeof input==='string'?input:input.url,location.href);
        if(url.pathname==='/api/business/catalog-versions'&&url.searchParams.get('teamID')==='${teamB}'){
          return nativeFetch(input,{...init,signal:undefined}).then(async response=>{
            const body=await response.text();
            let release;
            const pending=new Promise(resolve=>{release=resolve;});
            window.__releaseCatalogVersionB=release;
            window.__catalogVersionBRequested=true;
            await pending;
            return new Response(body,{status:response.status,statusText:response.statusText,headers:response.headers});
          });
        }
        return nativeFetch(input,init);
      };
    })()`);
    await replaceInputValue('input[aria-label="团队 ID"]', String(teamB));
    await until(async () => (await evaluate("window.__catalogVersionBRequested")) === true);
    await replaceInputValue('input[aria-label="团队 ID"]', String(teamA));
    await until(async () => (await text()).includes("CNY / per-action"));
    await evaluate("window.__releaseCatalogVersionB()");
    await new Promise((resolve) => setTimeout(resolve, 250));
    assert.equal((await text()).includes("AED / per-hour"), false);
    assert.equal(
      await evaluate("document.querySelector('input[aria-label=\"团队 ID\"]').value"),
      String(teamA),
    );
    assert.equal(
      readUrls.some((value) => {
        const url = new URL(value);
        return (
          url.searchParams.get("expectedActorID") === String(adminID) &&
          url.searchParams.get("teamID") === String(teamA)
        );
      }),
      true,
    );
    console.log(
      "PASS catalog maintenance Chromium 1440/390, keyboard, exact-key retry and A→B→A stale response isolation",
    );
  } finally {
    socket?.close();
    await closeBrowser();
  }
}
