import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { beginAccessDraft, type AccessDraft } from "../../src/components/customer/access-draft";
import { accessRecoveryKey } from "../../src/components/customer/access-recovery";
export type RecoveryBrowserFixture = {
  inquiryScope?: {
    headers: Record<string, string>;
    staffID: number;
    reparent: () => Promise<() => Promise<void>>;
    transfer: () => Promise<() => Promise<void>>;
  };
  crm?: { linkID: number; linkRevision: number };
  revocation?: { email: string; customerID: number; sourceID: number };
  grantSuccess?: { email: string; customerID: number };
  staffID: number;
  customerID: number;
  otherCaseID: number;
  checkpoint: () => Promise<void>;
  unchanged: () => Promise<void>;
};
export async function recoveryBrowser(d: {
  base: string;
  caseID: number;
  headers: Record<string, string>;
  otherHeaders: Record<string, string>;
  fixture: RecoveryBrowserFixture;
  send: (method: string, params?: Record<string, unknown>) => Promise<unknown>;
  evaluate: (source: string) => Promise<unknown>;
  click: (label: string) => Promise<unknown>;
  until: (check: () => Promise<boolean>) => Promise<void>;
  fresh: () => Promise<void>;
  verify: (name: string, run: () => Promise<void>) => Promise<void>;
}) {
  const { send, evaluate, click, until, fixture } = d;
  const target = { kind: "service-case" as const, id: d.caseID };
  const pending = beginAccessDraft(
    fixture.staffID,
    fixture.customerID,
    target,
    {
      action: "grant",
      expectedActorID: fixture.staffID,
      customerID: fixture.customerID,
      target,
      capability: "view",
      expected: { view: 0, confirm: 0 },
      origin: { kind: "independent" },
      reason: "Fictional recovery reason",
      evidence: "Fictional private recovery evidence",
    },
    randomUUID(),
  );
  const receipt = {
    customerID: fixture.customerID,
    target,
    revisions: { view: 1, confirm: 0 },
    changedCount: 1,
    replayed: true,
  };
  const record = async () =>
    JSON.parse(
      String(await evaluate("sessionStorage.getItem(" + JSON.stringify(accessRecoveryKey) + ")")),
    );
  const visible = async () =>
    (await evaluate("!!document.querySelector('textarea[aria-label=原授权请求]')")) === true;
  const frozen = async () =>
    (await evaluate("document.querySelector('.support-grid > section.support-panel')?.inert")) ===
    true;
  let script: string | undefined;
  async function setup(
    mode = "real",
    hold = false,
    seed: AccessDraft | null = pending,
    firstCaseID = d.caseID,
  ) {
    await send("Network.setExtraHTTPHeaders", { headers: d.headers });
    await d.fresh();
    await evaluate(
      "sessionStorage.setItem(" +
        JSON.stringify(accessRecoveryKey) +
        "," +
        JSON.stringify(JSON.stringify(seed)) +
        ")",
    );
    if (seed === null)
      await evaluate("sessionStorage.removeItem(" + JSON.stringify(accessRecoveryKey) + ")");
    const source = `(() => {
      const original = window.fetch.bind(window), settings = ${JSON.stringify({ mode, hold, receipt })};
      window.__testStorage = window.sessionStorage;
      window.__recoveryMode = settings.mode;
      window.__holdRecoveryScope = settings.hold;
      window.__recoveryPosts = [];
      window.__recoveryStatuses = [];
      window.__businessPosts = 0;
      window.__siblingPosts = [];
      window.__scopeDone = false;
      window.__scopeRequests = 0;
      window.__siblingStatuses = [];
      if (settings.mode === "initial-hidden") {
        window.__testHidden = true;
        Object.defineProperty(document, "hidden", {get() {return window.__testHidden;}});
      }

      window.fetch = async (...args) => {
        const url = String(args[0]), init = args[1] || {};
        if (url.includes("resource=grants")) window.__scopeRequests++;
        if (url.startsWith("/api/business/ai?") && settings.mode.includes("ai-denied"))
          return new Response(JSON.stringify({enabled:false,tasks:[{id:99,status:"unconfigured"}]}));
        if (init.method === "POST" &&
            ((url === "/api/customer/links" && settings.mode === "hold-legacy-denied") ||
             (url === "/api/business/ai" && settings.mode === "hold-ai-denied"))) {
          window.__siblingPosts.push(url);
          return new Promise(resolve => {
            window.__releaseSibling = () => resolve(new Response(JSON.stringify({error:"MOCK delayed refusal"}),{status:403}));
          });
        }
        if (init.method === "POST" && url !== "/api/customer/access") {
          window.__siblingPosts.push(url);
          if (window.__recoveryMode === "siblings") throw Error("MOCK sibling write transport");
        }
        if (url === "/api/business" && init.method === "POST") window.__businessPosts++;
        if (url === "/api/customer/access" && init.method === "POST") {
          window.__recoveryPosts.push(init.body);
          if (window.__recoveryMode === "hold-post409")
            return new Promise(resolve => {
              window.__releasePost409 = () => resolve(new Response("{}",{status:409}));
            });
          if (window.__recoveryMode === "not-found") {
            const response = new Response(null, {status:404});
            response.json = () => new Promise(() => {});
            return response;
          }
          if (window.__recoveryMode === "loss") throw Error("MOCK UI transport: committed response lost");
          if (window.__recoveryMode === "success") return new Response(JSON.stringify(settings.receipt), {status: 200});
          if (window.__recoveryMode === "hold-post")
            return new Promise(resolve => { window.__releaseRecoveryPost = () => resolve(new Response(JSON.stringify(settings.receipt), {status: 200})); });
        }
        const response = await original(...args);
        if (url.includes("resource=grants")) window.__scopeDone = true;
        if (init.method === "POST" && url !== "/api/customer/access")
          window.__siblingStatuses.push(response.status);
        if (url === "/api/business" && window.__recoveryMode === "hold-business")
          return new Promise(resolve => { window.__releaseBusinessDirectory = () => resolve(response); });
        if (url === "/api/customer/access" && init.method === "POST") window.__recoveryStatuses.push(response.status);
        if (url.includes("resource=grants") && response.ok && window.__holdRecoveryScope) {
          const value = await response.json(), result = new Response(JSON.stringify(value), {status: response.status});
          result.json = () => new Promise(resolve => { window.__releaseRecoveryScope = () => resolve(value); });
          return result;
        }
        return response;
      };
      if (settings.mode === "storage-error")
        Object.defineProperty(window, "sessionStorage", {get() { throw Error("MOCK unavailable session storage"); }});
    })()`;
    const registered = (await send("Page.addScriptToEvaluateOnNewDocument", { source })) as {
      identifier: string;
    };
    script = registered.identifier;
    await send("Page.navigate", { url: d.base + "/business-center?id=" + firstCaseID });
    await until(
      async () =>
        (await evaluate(
          "document.readyState==='complete' && typeof window.__recoveryMode==='string'",
        )) === true,
    );
  }
  async function cleanup() {
    try {
      await evaluate(
        "(window.__testStorage || sessionStorage).removeItem(" +
          JSON.stringify(accessRecoveryKey) +
          ")",
      );
    } catch {}
    if (script) await send("Page.removeScriptToEvaluateOnNewDocument", { identifier: script });
    script = undefined;
    await send("Network.setExtraHTTPHeaders", { headers: d.headers });
    await d.fresh();
  }
  async function verify(name: string, run: () => Promise<void>) {
    await d.verify("D3a2c " + name, async () => {
      try {
        await run();
        await fixture.unchanged();
      } catch (error) {
        mkdirSync(".local/crm-d1d-recovery-ui", { recursive: true });
        writeFileSync(
          ".local/crm-d1d-recovery-ui/browser-failure.json",
          JSON.stringify(
            {
              name,
              fixtureIDs: { caseID: d.caseID, otherCaseID: fixture.otherCaseID },
              state: await evaluate(
                `({
  text: document.body.innerText,
  buttons: Array.from(document.querySelectorAll("aside button")).map(b => ({
    text: b.textContent,
    disabled: b.disabled,
    inert: !!b.closest("[inert]"),
  })),
  focus: document.hasFocus(),
})`,
              ),
            },
            null,
            2,
          ),
        );
        throw error;
      } finally {
        await cleanup();
      }
    });
  }
  await fixture.checkpoint();
  await verify("native scoped GET / blur JSON race / real503 zero writes", async () => {
    await setup("real", true);
    await until(
      async () => (await evaluate("typeof window.__releaseRecoveryScope==='function'")) === true,
    );
    assert.equal(await visible(), false);
    assert.equal(await frozen(), true);
    await evaluate("window.dispatchEvent(new Event('blur')); window.__releaseRecoveryScope()");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(await visible(), false);
    await evaluate("window.__holdRecoveryScope=false; window.dispatchEvent(new Event('focus'))");
    await until(visible);
    assert.equal((await record()).body, pending.body);
    await until(
      async () =>
        (await evaluate(
          "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='保存说明')",
        )) === true,
    );
    assert.equal(
      await evaluate(
        "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='保存说明')",
      ),
      true,
    );
    await click("保存说明");
    assert.equal(await evaluate("window.__businessPosts"), 0);
    for (const width of [1440, 390]) {
      await send("Emulation.setDeviceMetricsOverride", {
        width,
        height: 1000,
        deviceScaleFactor: 1,
        mobile: width === 390,
      });
      await evaluate(
        "document.querySelector('[aria-label=恢复原授权请求]').scrollIntoView({behavior:'instant',block:'start'})",
      );
      assert.equal(await evaluate("document.documentElement.scrollWidth<=window.innerWidth"), true);
      const png = (await send("Page.captureScreenshot", {
        format: "png",
        captureBeyondViewport: false,
      })) as { data: string };
      mkdirSync(".local/crm-d1d-recovery-ui", { recursive: true });
      writeFileSync(
        ".local/crm-d1d-recovery-ui/" + width + ".png",
        Buffer.from(png.data, "base64"),
      );
    }
    await evaluate(
      "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='按原请求重试').focus()",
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
    assert.equal(await evaluate("document.activeElement.textContent.trim()"), "安全刷新");
    await click("按原请求重试");
    await until(async () => (await evaluate("window.__recoveryStatuses.includes(503)")) === true);
    assert.equal((await record()).operationKey, pending.operationKey);
    assert.equal((await record()).state, "unknown");
    assert.equal(await frozen(), true);
    await evaluate("sessionStorage.removeItem(" + JSON.stringify(accessRecoveryKey) + ")");
    await click("安全刷新");
    await until(
      async () => (await visible()) && (await record())?.operationKey === pending.operationKey,
    );
    assert.equal((await record()).body, pending.body);
    assert.equal(await evaluate("window.__recoveryPosts.length"), 1);
  });
  await verify(
    "wrong target preserves key; original target restores after current scope read",
    async () => {
      await setup("hold-business");
      await until(visible);
      await until(
        async () =>
          (await evaluate("typeof window.__releaseBusinessDirectory==='function'")) === true,
      );
      await evaluate("window.__recoveryMode='real';window.__releaseBusinessDirectory()");
      await until(
        async () =>
          (await evaluate(
            "Array.from(document.querySelectorAll('aside button')).some(b=>b.textContent.trim().startsWith(" +
              JSON.stringify("#" + fixture.otherCaseID + " ") +
              ")&&!b.disabled&&!b.closest('[inert]'))",
          )) === true,
      );
      const navigation = (await evaluate(
        "Array.from(document.querySelectorAll('aside button')).map(b=>({text:b.textContent.trim(),disabled:b.disabled,inert:!!b.closest('[inert]')}))",
      )) as { text: string; disabled: boolean; inert: boolean }[];
      const destination = navigation.find((b) =>
        b.text.startsWith("#" + fixture.otherCaseID + " "),
      );
      assert.ok(destination, JSON.stringify(navigation));
      assert.equal(destination.disabled, false);
      assert.equal(destination.inert, false);
      await evaluate(
        "Array.from(document.querySelectorAll('aside button')).find(b=>b.textContent.trim().startsWith(" +
          JSON.stringify("#" + fixture.otherCaseID + " ") +
          "))?.click()",
      );
      await until(
        async () =>
          !(await visible()) &&
          String(await evaluate("document.body.innerText")).includes("与当前目标不符"),
      );
      assert.equal((await record()).operationKey, pending.operationKey);
      assert.equal(await frozen(), true);
      await evaluate("sessionStorage.removeItem(" + JSON.stringify(accessRecoveryKey) + ")");
      await click("安全刷新");
      assert.equal(await visible(), false);
      assert.equal(await frozen(), true);
      await evaluate(
        "Array.from(document.querySelectorAll('aside button')).find(b=>b.textContent.trim().startsWith(" +
          JSON.stringify("#" + d.caseID + " ") +
          "))?.click()",
      );
      await until(visible);
      assert.equal((await record()).body, pending.body);
    },
  );
  await verify("actual switched employee403 clears parent DOM and pending cache", async () => {
    await setup();
    await until(visible);
    await send("Network.setExtraHTTPHeaders", { headers: d.otherHeaders });
    await click("安全刷新");
    await until(async () =>
      String(await evaluate("document.body.innerText")).includes("登录身份已失效"),
    );
    assert.equal(await visible(), false);
    assert.equal(await record(), null);
    assert.equal(await evaluate("document.querySelector('section.support-panel')"), null);
  });
  await verify(
    "new SSR employee removes another staff cache without rendering old body",
    async () => {
      await setup();
      await until(visible);
      await send("Network.setExtraHTTPHeaders", { headers: d.otherHeaders });
      await send("Page.reload", { ignoreCache: true });
      await until(async () => !(await visible()) && (await record()) === null && !(await frozen()));
      assert.equal(await evaluate("window.__recoveryPosts.length"), 0);
    },
  );
  await verify(
    "MOCK transport response loss reloads exact body/key and strict receipt clears it",
    async () => {
      await setup("loss");
      await until(visible);
      await click("按原请求重试");
      await until(async () => (await evaluate("window.__recoveryPosts.length===1")) === true);
      const first = await evaluate("window.__recoveryPosts[0]");
      assert.equal(first, pending.body);
      assert.equal((await record()).state, "unknown");
      await send("Page.reload", { ignoreCache: true });
      await until(
        async () =>
          (await visible()) && (await evaluate("window.__recoveryPosts.length===0")) === true,
      );
      assert.equal((await record()).operationKey, pending.operationKey);
      await evaluate("window.__recoveryMode='success'");
      await click("按原请求重试");
      await until(async () => (await record()) === null && !(await visible()) && !(await frozen()));
      assert.equal(await evaluate("window.__recoveryPosts[0]"), first);
    },
  );
  await verify(
    "MOCK storage unavailable hides private cache and freezes sibling forms",
    async () => {
      await setup("storage-error");
      await until(async () =>
        String(await evaluate("document.body.innerText")).includes("无法安全使用本机会话存储"),
      );
      assert.equal(await visible(), false);
      assert.equal(await frozen(), true);
      assert.equal(await evaluate("window.__recoveryPosts.length"), 0);
      await until(
        async () =>
          (await evaluate(
            "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='保存说明')",
          )) === true,
      );
      assert.equal(
        await evaluate(
          "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='保存说明')",
        ),
        true,
      );
      await click("保存说明");
      assert.equal(await evaluate("window.__businessPosts"), 0);
    },
  );
  await verify(
    "cold wrong page retains exact key through cache loss and return navigation",
    async () => {
      await setup("real", false, pending, fixture.otherCaseID);
      await until(async () =>
        String(await evaluate("document.body.innerText")).includes("与当前目标不符"),
      );
      assert.equal(await visible(), false);
      assert.equal(await frozen(), true);
      await evaluate("sessionStorage.removeItem(" + JSON.stringify(accessRecoveryKey) + ")");
      const label = "#" + d.caseID + " ";
      await until(
        async () =>
          (await evaluate(
            "Array.from(document.querySelectorAll('aside button')).some(b=>b.textContent.trim().startsWith(" +
              JSON.stringify(label) +
              ")&&!b.disabled&&!b.closest('[inert]'))",
          )) === true,
      );
      await evaluate(
        "Array.from(document.querySelectorAll('aside button')).find(b=>b.textContent.trim().startsWith(" +
          JSON.stringify(label) +
          ")).click()",
      );
      await until(visible);
      assert.equal((await record()).body, pending.body);
      assert.equal((await record()).operationKey, pending.operationKey);
    },
  );
  await verify(
    "editing retry persists pending before POST; reload freezes original request",
    async () => {
      await setup("hold-post", false, { ...pending, state: "editing" });
      await until(visible);
      assert.equal(await frozen(), false);
      await click("按原请求重试");
      await until(
        async () => (await evaluate("typeof window.__releaseRecoveryPost==='function'")) === true,
      );
      assert.equal((await record()).state, "pending");
      assert.equal(await frozen(), true);
      await send("Page.reload", { ignoreCache: true });
      await until(visible);
      assert.equal((await record()).state, "unknown");
      assert.equal((await record()).body, pending.body);
      assert.equal(await frozen(), true);
    },
  );
  await verify(
    "MOCK POST404 headers hide evidence before stalled JSON; fresh scope restores original",
    async () => {
      await setup("not-found");
      await until(visible);
      await click("按原请求重试");
      await until(async () => !(await visible()));
      assert.equal(await frozen(), true);
      assert.equal((await record()).operationKey, pending.operationKey);
      await evaluate("window.__recoveryMode='real'");
      await click("安全刷新");
      await until(visible);
      assert.equal((await record()).body, pending.body);
    },
  );
  await verify(
    "storage replaced during retry cannot overwrite newer operation or unlock siblings",
    async () => {
      await setup("hold-post");
      await until(visible);
      await click("按原请求重试");
      await until(
        async () => (await evaluate("typeof window.__releaseRecoveryPost==='function'")) === true,
      );
      const newer = { ...pending, operationKey: randomUUID() };
      newer.body = JSON.stringify({
        ...JSON.parse(pending.body),
        operationKey: newer.operationKey,
      });
      await evaluate(
        "sessionStorage.setItem(" +
          JSON.stringify(accessRecoveryKey) +
          "," +
          JSON.stringify(JSON.stringify(newer)) +
          "); window.__releaseRecoveryPost()",
      );
      await until(async () =>
        String(await evaluate("document.body.innerText")).includes("记录已变化"),
      );
      assert.equal(await visible(), false);
      assert.equal(await frozen(), true);
      assert.equal((await record()).operationKey, newer.operationKey);
    },
  );
  await verify(
    "independent child writes blocked by actual pointer and keyboard; parent callbacks guard synthetic events",
    async () => {
      await setup("siblings", false, null);
      await until(
        async () =>
          !(await frozen()) &&
          (await evaluate("!!document.querySelector('fieldset fieldset textarea')")) === true,
      );
      await evaluate("document.querySelector('input[type=email]').focus()");
      await send("Input.insertText", { text: "fictional@example.invalid" });
      await evaluate("document.querySelector('fieldset fieldset textarea').focus()");
      await send("Input.insertText", { text: "Fictional independent child revoke reason" });
      const child =
        "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='撤销关联')";
      assert.equal(await evaluate("!!(" + child + ") && !(" + child + ").disabled"), true);
      await evaluate(
        "sessionStorage.setItem(" +
          JSON.stringify(accessRecoveryKey) +
          "," +
          JSON.stringify(JSON.stringify(pending)) +
          ")",
      );
      await click("安全刷新");
      await until(visible);
      assert.equal(await frozen(), true);
      assert.equal(await evaluate("!!(" + child + ") && !(" + child + ").disabled"), true);
      await evaluate("(" + child + ").scrollIntoView({block:'center',behavior:'instant'})");
      const rect = (await evaluate(
        "(()=>{const r=(" +
          child +
          ").getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2}})()",
      )) as { x: number; y: number };
      for (const type of ["mousePressed", "mouseReleased"])
        await send("Input.dispatchMouseEvent", { type, ...rect, button: "left", clickCount: 1 });
      await evaluate("(" + child + ").focus()");
      assert.equal(await evaluate("document.activeElement===(" + child + ")"), false);
      for (const type of ["keyDown", "keyUp"])
        await send("Input.dispatchKeyEvent", {
          type,
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
        });
      assert.deepEqual(await evaluate("window.__siblingPosts"), []);
      await until(
        async () =>
          (await evaluate(
            "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='保存说明')",
          )) === true,
      );
      assert.equal(
        await evaluate(
          "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='保存说明')",
        ),
        true,
      );
      await click("保存说明");
      const copy =
        "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='以新格式另存一版')";
      assert.equal(await evaluate("!!(" + copy + ")"), true);
      await evaluate("(" + copy + ").click()");
      assert.equal(
        await evaluate("document.querySelector('textarea[data-field-label=方案名称]').value"),
        "",
      );
      assert.deepEqual(await evaluate("window.__siblingPosts"), []);
    },
  );
  await verify(
    "actual unauthenticated scope401 expires old parent and removes own cache",
    async () => {
      await setup();
      await until(visible);
      await send("Network.setExtraHTTPHeaders", { headers: {} });
      await click("安全刷新");
      await until(async () =>
        String(await evaluate("document.body.innerText")).includes("登录身份已失效"),
      );
      assert.equal(await visible(), false);
      assert.equal(await record(), null);
      assert.equal(await evaluate("!!document.querySelector('.support-grid')"), false);
    },
  );
  await verify(
    "MOCK initial hidden document does not reveal evidence before foreground scope recheck",
    async () => {
      await setup("initial-hidden");
      await until(async () => (await evaluate("window.__scopeDone")) === true);
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(await visible(), false);
      assert.equal(await frozen(), true);
      await evaluate(
        "window.__testHidden=false;document.dispatchEvent(new Event('visibilitychange'))",
      );
      await until(visible);
      assert.equal((await record()).operationKey, pending.operationKey);
    },
  );
  await verify("ordinary native lookup denial also clears editing recovery cache", async () => {
    await setup("real", false, { ...pending, state: "editing" });
    await until(visible);
    await until(
      async () => (await evaluate("!!document.querySelector('input[type=email]')")) === true,
    );
    await evaluate("document.querySelector('input[type=email]').focus()");
    await send("Input.insertText", { text: "fictional@example.invalid" });
    await send("Network.setExtraHTTPHeaders", { headers: d.otherHeaders });
    await click("核验客户");
    await until(async () =>
      String(await evaluate("document.body.innerText")).includes("登录身份已失效"),
    );
    assert.equal(await visible(), false);
    assert.equal(await record(), null);
  });
  async function legacyReady() {
    await until(
      async () =>
        !(await frozen()) &&
        (await evaluate("!!document.querySelector('fieldset fieldset textarea')")) === true,
    );
    await evaluate("document.querySelector('input[type=email]').focus()");
    await send("Input.insertText", { text: "fictional@example.invalid" });
    await evaluate("document.querySelector('fieldset fieldset textarea').focus()");
    await send("Input.insertText", { text: "Fictional held legacy write reason" });
    await until(
      async () =>
        (await evaluate(
          "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='撤销关联'&&!b.disabled)",
        )) === true,
    );
  }
  async function navigate(id: number) {
    const expression =
      "Array.from(document.querySelectorAll('aside button')).find(b=>b.textContent.trim().startsWith(" +
      JSON.stringify("#" + id + " ") +
      "))";
    await until(
      async () =>
        (await evaluate("!!(" + expression + ") && !(" + expression + ").disabled")) === true,
    );
    await evaluate("(" + expression + ").click()");
  }
  await verify(
    "review3 foreground during POST409 queues a fresh scope before unlocking",
    async () => {
      await setup("hold-post409", false, { ...pending, state: "editing" });
      await until(visible);
      await click("按原请求重试");
      await until(
        async () => (await evaluate("typeof window.__releasePost409==='function'")) === true,
      );
      await evaluate(
        "window.__holdRecoveryScope=true;window.dispatchEvent(new Event('blur'));window.dispatchEvent(new Event('focus'))",
      );
      await evaluate("window.__releasePost409()");
      await new Promise((resolve) => setTimeout(resolve, 100));
      assert.equal(await evaluate("window.__scopeRequests"), 2);
      assert.equal(await frozen(), true);
      assert.equal(await visible(), false);
      await until(
        async () => (await evaluate("typeof window.__releaseRecoveryScope==='function'")) === true,
      );
      await evaluate("window.__releaseRecoveryScope()");
      await until(async () => (await visible()) && !(await frozen()));
    },
  );
  await verify(
    "review4 MOCK unrelated and session storage events do not foreground a blurred window",
    async () => {
      await setup();
      await until(visible);
      const before = await evaluate("window.__scopeRequests");
      await evaluate("window.dispatchEvent(new Event('blur'))");
      for (const area of ["localStorage", "sessionStorage"]) {
        await evaluate(
          "window.dispatchEvent(new StorageEvent('storage',{key:null,storageArea:" + area + "}))",
        );
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(await evaluate("window.__scopeRequests"), before);
        assert.equal(await visible(), false);
        assert.equal(await frozen(), true);
      }
      await evaluate("window.dispatchEvent(new Event('focus'))");
      await until(visible);
    },
  );
  await verify("review5 MOCK old A-B-A child refusal cannot erase current recovery", async () => {
    await setup("hold-legacy-denied", false, { ...pending, state: "editing" });
    await until(visible);
    await legacyReady();
    await click("撤销关联");
    await until(
      async () => (await evaluate("typeof window.__releaseSibling==='function'")) === true,
    );
    await navigate(fixture.otherCaseID);
    await until(async () => !(await visible()));
    await navigate(d.caseID);
    await until(visible);
    const newer = { ...pending, operationKey: randomUUID() };
    newer.body = JSON.stringify({ ...JSON.parse(pending.body), operationKey: newer.operationKey });
    await evaluate(
      "sessionStorage.setItem(" +
        JSON.stringify(accessRecoveryKey) +
        "," +
        JSON.stringify(JSON.stringify(newer)) +
        ")",
    );
    await navigate(fixture.otherCaseID);
    await until(async () => !(await visible()));
    await navigate(d.caseID);
    await until(
      async () =>
        (await visible()) &&
        (await evaluate("document.querySelector('textarea[aria-label=原授权请求]').value")) ===
          newer.body,
    );
    await evaluate("window.__releaseSibling()");
    await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal((await record())?.operationKey, newer.operationKey);
    assert.equal(await visible(), true);
    assert.equal(await frozen(), true);
  });
  for (const ai of [false, true])
    await verify(
      "review6 MOCK held " + (ai ? "AI" : "legacy") + " write prevents recovery POST",
      async () => {
        await setup(ai ? "hold-ai-denied" : "hold-legacy-denied", false, {
          ...pending,
          state: "editing",
        });
        await until(visible);
        if (ai)
          await until(
            async () =>
              (await evaluate(
                "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='取消任务')",
              )) === true,
          );
        else await legacyReady();
        await click(ai ? "取消任务" : "撤销关联");
        await until(
          async () => (await evaluate("typeof window.__releaseSibling==='function'")) === true,
        );
        await click("按原请求重试");
        await new Promise((resolve) => setTimeout(resolve, 100));
        assert.equal(await evaluate("window.__recoveryPosts.length"), 0);
        assert.equal(
          await evaluate(
            "Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='按原请求重试').disabled",
          ),
          true,
        );
        await evaluate("window.__releaseSibling()");
        await until(async () => (await record()) === null);
      },
    );
  for (const ai of [false, true])
    await verify(
      "review7 actual " + (ai ? "AI" : "parent") + " native refusal clears recovery",
      async () => {
        await setup(ai ? "native-ai-denied" : "real", false, { ...pending, state: "editing" });
        await until(visible);
        const button = ai ? "取消任务" : "保存说明";
        await until(
          async () =>
            (await evaluate(
              "Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()===" +
                JSON.stringify(button) +
                ")",
            )) === true,
        );
        await send("Network.setExtraHTTPHeaders", { headers: {} });
        await click(button);
        await until(
          async () =>
            (await evaluate("window.__siblingStatuses.some(s=>s===401||s===403)")) === true,
        );
        assert.equal(await visible(), false);
        assert.equal(await record(), null);
        assert.equal(await evaluate("!!document.querySelector('.support-grid')"), false);
      },
    );
}
