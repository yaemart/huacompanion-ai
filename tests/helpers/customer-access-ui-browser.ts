import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync, existsSync, readFileSync, mkdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
type CDP = {
  result?: { value?: unknown };
  exceptionDetails?: unknown;
  data?: string;
  targetId?: string;
};
export async function accessBrowser(
  base: string,
  headers: Record<string, string>,
  caseID: number,
  email: string,
  otherHeaders: Record<string, string>,
  review?: {
    legacyEmail: string;
    inactiveEmail: string;
    inquiryID: number;
    move: () => Promise<number>;
    cutover?: {
      email: string;
      customerID: number;
      mutationEmail: string;
      operatorHeaders: Record<string, string>;
      operatorID: number;
      legacyLinkID: number;
    };
  },
  recovery?: import("./customer-access-recovery-browser").RecoveryBrowserFixture,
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
    let failBusinessPost = false;
    socket.addEventListener("message", (event) => {
      const data = JSON.parse(String(event.data)),
        pending = requests.get(data.id);
      if (data.method === "Fetch.requestPaused") {
        const method =
          failBusinessPost && data.params.request.method === "POST"
            ? "Fetch.failRequest"
            : "Fetch.continueRequest";
        socket!.send(
          JSON.stringify({
            id: ++id,
            method,
            params: {
              requestId: data.params.requestId,
              ...(method === "Fetch.failRequest" ? { errorReason: "Failed" } : {}),
            },
          }),
        );
      }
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
    const text = async () => String(await evaluate("document.body?.innerText ?? ''"));
    snapshot = text;
    const click = (label: string) =>
      evaluate(
        "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===" +
          JSON.stringify(label) +
          ")?.click()",
      );
    await send("Page.enable");
    await send("Page.bringToFront");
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
    await until(async () => /登录身份已(?:变化|失效)/.test(await text()));
    assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
    assert.doesNotMatch(await text(), /代表证据|共 26 条来源/);
    await send("Network.setExtraHTTPHeaders", { headers });
    await send("Page.navigate", {
      url: base + "/business-center?id=" + caseID + "&reauth=" + Date.now(),
    });
    await until(
      async () => (await evaluate("!!document.querySelector('input[type=email]')")) === true,
    );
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
    await until(async () => /登录身份已(?:变化|失效)/.test(await text()));
    assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
    assert.doesNotMatch(await text(), /代表证据|共 26 条来源/);
    assert.equal(await evaluate("sessionStorage.length"), 0);
    if (review) {
      const failures: unknown[] = [];
      async function verify(name: string, fn: () => Promise<void>) {
        try {
          await fn();
          console.log("PASS D3a1 review " + name);
        } catch (e) {
          failures.push(e);
          console.error("FAIL D3a1 review " + name + ": " + String(e));
        }
      }
      async function fresh() {
        await send("Network.setExtraHTTPHeaders", { headers });
        const url = base + "/business-center?id=" + caseID + "&uiReview=" + Date.now();
        await send("Page.navigate", { url });
        await until(
          async () =>
            (await evaluate("location.href")) === url &&
            (await evaluate("document.readyState")) === "complete",
        );
        await until(
          async () =>
            String(await text()).includes("客户业务授权") &&
            (await evaluate("document.querySelector('input[type=email]').value")) === "",
        );
      }
      async function input(value: string, selector = "input[type=email]") {
        await evaluate("document.querySelector(" + JSON.stringify(selector) + ").focus()");
        await send("Input.insertText", { text: value });
      }
      async function verifyAccount(value: string, marker: string) {
        await input(value);
        await click("核验客户");
        await until(
          async () =>
            String(await text()).includes(marker) &&
            (marker === "无法核验" ||
              (await evaluate(
                "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='更换客户')",
              )) === true),
        );
      }
      if (recovery)
        await (
          await import("./customer-inquiry-access-browser")
        ).inquiryAccessBrowser({
          fixture: recovery,
          base,
          headers,
          inquiryID: review.inquiryID,
          caseID,
          email,
          otherHeaders,
          send,
          evaluate,
          click,
          until,
          fresh,
          verifyAccount,
          verify,
        });
      if (recovery)
        await (
          await import("./customer-crm-grant-browser")
        ).crmGrantBrowser({
          fixture: recovery,
          caseID,
          email,
          otherHeaders,
          send,
          evaluate,
          click,
          until,
          fresh,
          verifyAccount,
          verify,
        });
      if (recovery)
        await (
          await import("./customer-revoke-browser")
        ).revokeBrowser({
          fixture: recovery,
          caseID,
          email,
          otherHeaders,
          send,
          evaluate,
          click,
          until,
          fresh,
          verifyAccount,
          verify,
        });
      if (recovery)
        await (
          await import("./customer-independent-grant-browser")
        ).grantBrowser({
          fixture: recovery,
          caseID,
          email,
          otherHeaders,
          send,
          evaluate,
          click,
          until,
          fresh,
          verifyAccount,
          verify,
        });
      if (recovery)
        await (
          await import("./customer-access-recovery-browser")
        ).recoveryBrowser({
          base,
          caseID,
          headers,
          otherHeaders,
          fixture: recovery,
          send,
          evaluate,
          click,
          until,
          fresh,
          verify,
        });
      await verify("legacy scope explicitly includes inquiry and future cases", async () => {
        await fresh();
        await verifyAccount(review.legacyEmail, "旧授权");
        assert.match(await text(), new RegExp("咨询 #" + review.inquiryID));
        assert.match(await text(), /现有及后续服务单/);
        assert.match(await text(), /关联与撤销/);
        assert.match(await text(), /报价确认规则/);
        for (const width of [1440, 390]) {
          await send("Emulation.setDeviceMetricsOverride", {
            width,
            height: 1000,
            deviceScaleFactor: 1,
            mobile: width === 390,
          });
          await evaluate("document.querySelector('fieldset fieldset').scrollIntoView()");
          const png = await send("Page.captureScreenshot", {
            format: "png",
            captureBeyondViewport: false,
          });
          writeFileSync(
            ".local/crm-d1d-staff-ui/legacy-" + width + ".png",
            Buffer.from(png.data!, "base64"),
          );
        }
      });
      await verify("native legacy denial removes old parent business DOM", async () => {
        await fresh();
        await verifyAccount(review.legacyEmail, "旧授权");
        await input("Fictional native denial reason", "fieldset fieldset textarea");
        await send("Network.setExtraHTTPHeaders", { headers: otherHeaders });
        await click("撤销关联");
        await until(async () => String(await text()).includes("登录身份已失效"));
        assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
        assert.doesNotMatch(await text(), /方案报价与服务履约|方案与报价版本|代表证据/);
      });
      await verify("inactive legacy revoke survives reactivation", async () => {
        await fresh();
        await verifyAccount(review.inactiveEmail, "无法核验");
        const reasonSelector = "fieldset fieldset textarea";
        assert.equal(
          await evaluate("!!document.querySelector(" + JSON.stringify(reasonSelector) + ")"),
          true,
        );
        await input("Fictional reviewed inactive-account revocation", reasonSelector);
        assert.equal(
          await evaluate(
            "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='确认核验并关联')?.disabled",
          ),
          true,
        );
        await click("撤销关联");
        await until(async () => String(await text()).includes("关联已撤销"));
      });
      if (review.cutover) {
        const fixture = review.cutover;
        await verify(
          "admin cutover preview shows fixed coverage and shared-message limits",
          async () => {
            await fresh();
            await verifyAccount(fixture.email, "旧授权");
            assert.equal(
              await evaluate("!!document.querySelector('[aria-label=管理员转换预检]')"),
              true,
            );
            await click("读取转换预检");
            await until(async () => String(await text()).includes("预检列出旧关联"));
            assert.match(await text(), new RegExp("旧关联 #" + fixture.legacyLinkID));
            assert.match(await text(), /消息：不可用/);
            assert.match(await text(), /待核对报价确认的服务单/);
            assert.equal(
              await evaluate(
                "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim().startsWith('应用转换')).disabled",
              ),
              true,
            );
            assert.equal(
              await evaluate(
                "document.querySelectorAll('[aria-label=管理员转换预检] input[type=checkbox]:checked').length",
              ),
              0,
            );
            for (const width of [1440, 390]) {
              await send("Emulation.setDeviceMetricsOverride", {
                width,
                height: 1000,
                deviceScaleFactor: 1,
                mobile: width === 390,
              });
              await evaluate(
                "document.querySelector('[aria-label=管理员转换预检]').scrollIntoView({behavior:'instant',block:'start'})",
              );
              assert.equal(
                await evaluate("document.documentElement.scrollWidth<=window.innerWidth"),
                true,
              );
              const png = await send("Page.captureScreenshot", {
                format: "png",
                captureBeyondViewport: false,
              });
              mkdirSync(".local/crm-d1d-staff-controls", { recursive: true });
              writeFileSync(
                ".local/crm-d1d-staff-controls/preview-" + width + ".png",
                Buffer.from(png.data!, "base64"),
              );
            }
            await send("Network.setExtraHTTPHeaders", { headers: otherHeaders });
            await click("读取转换预检");
            await until(async () => /登录身份已(?:变化|失效)/.test(await text()));
            assert.equal(
              await evaluate("!!document.querySelector('[aria-label=管理员转换预检]')"),
              false,
            );
            assert.equal(await evaluate("!!document.querySelector('input[type=email]')"), false);
          },
        );

        for (const delayed of [false, true]) {
          await verify(
            "legacy write invalidates cutover preview and late response " + delayed,
            async () => {
              await fresh();
              await verifyAccount(delayed ? fixture.mutationEmail : review.legacyEmail, "旧授权");
              await input(
                "Fictional reviewed legacy preview mutation",
                "fieldset fieldset textarea",
              );
              await click("确认核验并关联");
              await until(async () => String(await text()).includes("已关联验证客户"));
              if (delayed) {
                await evaluate(`(() => {
                const original = window.fetch.bind(window);
                window.fetch = async (...args) => {
                  const response = await original(...args);
                  if (String(args[0]).includes("resource=cutover-preview"))
                    return new Promise(resolve => { window.__releaseCutoverPreview = () => resolve(response); });
                  return response;
                };
              })()`);
              }
              await click("读取转换预检");
              if (delayed)
                await until(
                  async () =>
                    (await evaluate("typeof window.__releaseCutoverPreview==='function'")) === true,
                );
              else await until(async () => String(await text()).includes("预检列出旧关联 1 条"));
              await click("撤销关联");
              await until(async () => String(await text()).includes("关联已撤销"));
              if (delayed) await evaluate("window.__releaseCutoverPreview()");
              await new Promise((r) => setTimeout(r, 100));
              assert.doesNotMatch(await text(), /预检列出旧关联/);
              if (delayed) {
                await fresh();
                await verifyAccount(delayed ? fixture.mutationEmail : review.legacyEmail, "旧授权");
              }
              await click("读取转换预检");
              await until(async () => String(await text()).includes("预检列出旧关联 0 条"));
            },
          );
        }
        await verify(
          "operation role has scoped lookup but no cross-account cutover entry",
          async () => {
            await send("Network.setExtraHTTPHeaders", { headers: fixture.operatorHeaders });
            const url = base + "/business-center?id=" + caseID + "&cutoverOperator=" + Date.now();
            await send("Page.navigate", { url });
            await until(
              async () =>
                (await evaluate("location.href")) === url &&
                (await evaluate("document.readyState")) === "complete",
            );
            await until(async () => String(await text()).includes("客户业务授权"));
            await verifyAccount(fixture.email, "旧授权");
            assert.equal(
              await evaluate("!!document.querySelector('[aria-label=管理员转换预检]')"),
              false,
            );
          },
        );
        await verify("late preview cannot restore data after changing customer", async () => {
          await fresh();
          await verifyAccount(fixture.email, "旧授权");
          await evaluate(`(() => {
            const original=window.fetch.bind(window);
            window.fetch=async (...args) => {
              const response=await original(...args);
              if(String(args[0]).includes("resource=cutover-preview")) {
                return new Promise(resolve => {
                  window.__releaseCutoverPreview=()=>resolve(response);
                });
              }
              return response;
            };
          })()`);
          await click("读取转换预检");
          await until(
            async () =>
              (await evaluate("typeof window.__releaseCutoverPreview==='function'")) === true,
          );
          await click("更换客户");
          await evaluate("window.__releaseCutoverPreview()");
          await new Promise((r) => setTimeout(r, 100));
          assert.equal(
            await evaluate("!!document.querySelector('[aria-label=管理员转换预检]')"),
            false,
          );
          assert.doesNotMatch(await text(), /预检列出旧关联/);
        });
      }
      for (const verified of [false, true])
        await verify("legacy private reason cleared on leave " + verified, async () => {
          await fresh();
          if (verified) await verifyAccount(review.legacyEmail, "旧授权");
          await input(
            "Fictional private legacy representative evidence",
            "fieldset fieldset textarea",
          );
          await evaluate("window.dispatchEvent(new Event('blur'))");
          assert.equal(
            await evaluate("document.querySelector('fieldset fieldset textarea').value"),
            "",
          );
          assert.equal(await evaluate("document.querySelector('input[type=email]').value"), "");
        });
      await verify("changing verified legacy customer clears old evidence", async () => {
        await fresh();
        await verifyAccount(review.legacyEmail, "旧授权");
        await input("Fictional previous customer identity evidence", "fieldset fieldset textarea");
        await click("更换客户");
        assert.equal(
          await evaluate("document.querySelector('fieldset fieldset textarea').value"),
          "",
        );
      });
      await verify("switch tab clears cached private data without click", async () => {
        await fresh();
        await verifyAccount(email, "共 26 条来源");
        const other = await send("Target.createTarget", { url: "about:blank", background: false });
        await until(async () => (await evaluate("document.hidden")) === true);
        await send("Network.setExtraHTTPHeaders", { headers: otherHeaders });
        await send("Target.activateTarget", { targetId: target.id });
        await until(async () => (await evaluate("document.hidden")) === false);
        assert.doesNotMatch(await text(), /代表证据|共 26 条来源/);
        assert.equal(await evaluate("document.querySelector('input[type=email]').value"), "");
        await send("Target.closeTarget", { targetId: other.targetId });
      });
      await verify("late lookup cannot repopulate after tab leave", async () => {
        await fresh();
        await evaluate(`(() => {
          const original = window.fetch.bind(window);
          window.fetch = async (...args) => {
            const response = await original(...args);
            if (String(args[0]) === "/api/customer/access" && args[1]?.method === "POST") {
              return new Promise((resolve) => {
                window.__releaseAccessLookup = () => resolve(response);
              });
            }
            return response;
          };
        })()`);
        await input(email);
        await click("核验客户");
        await until(
          async () => (await evaluate("typeof window.__releaseAccessLookup==='function'")) === true,
        );
        await evaluate("window.dispatchEvent(new Event('blur'))");
        await evaluate("window.__releaseAccessLookup()");
        await new Promise((r) => setTimeout(r, 100));
        assert.equal(await evaluate("document.querySelector('input[type=email]').value"), "");
        assert.doesNotMatch(await text(), /新授权|代表证据/);
      });
      await verify("same case new inquiry resets verified account and evidence", async () => {
        await fresh();
        await verifyAccount(review.legacyEmail, "旧授权");
        await input("Fictional old inquiry verification evidence", "fieldset fieldset textarea");
        const next = await review.move();
        await evaluate(
          "Array.from(document.querySelectorAll('label')).find(l=>l.textContent.includes('原因／完成说明')).querySelector('input').focus()",
        );
        await send("Input.insertText", { text: "Fictional refresh after parent relation changed" });
        failBusinessPost = true;
        await send("Fetch.enable", {
          patterns: [{ urlPattern: base + "/api/business", requestStage: "Request" }],
        });
        await click("更新阶段");
        await until(
          async () =>
            (await evaluate(
              "!!document.querySelector('a[href=\"/admin/collections/inquiries/" + next + "\"]')",
            )) === true,
        );
        assert.equal(await evaluate("document.querySelector('input[type=email]').value"), "");
        assert.equal(
          await evaluate("document.querySelector('fieldset fieldset textarea')?.value || ''"),
          "",
        );
        assert.doesNotMatch(await text(), /客户 #/);
        await send("Fetch.disable");
        failBusinessPost = false;
      });
      if (failures.length) throw new AggregateError(failures, "D3a1 browser review regressions");
    }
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
