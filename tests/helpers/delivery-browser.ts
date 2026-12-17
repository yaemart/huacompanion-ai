import assert from "node:assert/strict";
import { entryBrowserDriver, type EntryBrowser } from "./inquiry-entry-browser-driver";
import { acceptanceBase } from "./customer-acceptance-server";

type Headers = Record<string, string>;
const el = (selector: string) =>
  "document.querySelector(" + JSON.stringify("[data-delivery] " + selector) + ")";
async function wait(b: EntryBrowser, expr: string) {
  try {
    await b.until(async () => (await b.evaluate("Boolean(" + expr + ")")) === true);
  } catch {
    throw Error(
      "Missing " + expr + " " + String(await b.evaluate("document.body?.innerText.slice(0,500)")),
    );
  }
}
async function press(b: EntryBrowser, selector: string) {
  await wait(b, el(selector) + " && !" + el(selector) + ".disabled");
  await b.evaluate(el(selector) + ".focus()");
  for (const type of ["keyDown", "keyUp"])
    await b.send("Input.dispatchKeyEvent", {
      type,
      key: "Enter",
      code: "Enter",
      windowsVirtualKeyCode: 13,
      ...(type === "keyDown" ? { text: "\r" } : {}),
    });
}
async function open(b: EntryBrowser, headers: Headers, path: string, width: number) {
  await b.send("Emulation.setFocusEmulationEnabled", { enabled: true });
  await b.send("Emulation.setDeviceMetricsOverride", {
    width,
    height: 900,
    mobile: false,
    deviceScaleFactor: 1,
  });
  if (headers.cookie)
    await b.send("Network.setCookie", {
      name: "hua-customer",
      value: headers.cookie.split("=")[1],
      url: acceptanceBase,
      httpOnly: true,
    });
  else await b.send("Network.setExtraHTTPHeaders", { headers });
  await b.send("Page.navigate", { url: acceptanceBase + path });
  await wait(b, el("[data-open]"));
  await press(b, "[data-open]");
  await wait(b, el("[data-loaded]"));
  assert.equal(await b.evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
  assert.doesNotMatch(
    String(await b.evaluate("document.querySelector('[data-delivery]').innerText")),
    /PRIVATE|signature|evidence/i,
  );
}
async function consent(b: EntryBrowser, selector: string, reason = false) {
  await press(b, selector);
  await wait(b, el("[data-consent]"));
  if (reason)
    await b.evaluate(`(()=>{const field=${el("textarea")};Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,"value").set.call(field,"Plans changed");
field.dispatchEvent(new Event("input",{bubbles:true}));})()`);
  assert.equal(await b.evaluate(el("[data-submit]") + ".disabled"), true);
  await b.evaluate(el("[data-consent]") + ".click()");
  await wait(b, "!" + el("[data-submit]") + ".disabled");
}
async function observe<T>(run: (b: EntryBrowser) => Promise<T>) {
  let result: T | undefined;
  await entryBrowserDriver(async (b) => {
    result = await run(b);
  });
  return result;
}
export const exerciseDeliveryBrowser = {
  staffSwitch: (h: Headers, other: Headers, id: number) =>
    observe(async (b) => {
      await b.send("Network.setExtraHTTPHeaders", { headers: h });
      await b.send("Page.navigate", { url: acceptanceBase + "/business-center" });
      const list = "document.querySelector('section[aria-label=待建项]')";
      await wait(b, list + " && document.body.innerText.includes('#" + id + " Public case')");
      await b.evaluate(list + ".querySelector('button').click()");
      await wait(b, list + ".querySelector('a')");
      await b.evaluate("window.dispatchEvent(new Event('blur'))");
      const exposed = await b.evaluate("!!" + list + "?.querySelector('a')");
      await open(b, h, "/business-center?id=" + id, 1440);
      await b.evaluate(`(()=>{const request=window.fetch.bind(window);let hold=true;
window.fetch=async(u,i)=>{const r=await request(u,i);
if(hold && u.includes("/delivery/workspace?")){hold=false;await new Promise(resolve=>window.release=resolve);}return r;};})()`);
      await press(b, "[data-open]");
      await wait(b, "window.release");
      await b.send("Network.setExtraHTTPHeaders", { headers: other });
      await b.evaluate("window.release()");
      await wait(b, "!" + el("[data-open]") + ".disabled");
      return [exposed, await b.evaluate("!!" + el("[data-loaded]"))];
    }),
  reject: (h: Headers, revoke: () => Promise<void>) =>
    observe(async (b) => {
      await open(b, h, "/en/account", 390);
      await consent(b, "[data-action=confirm]");
      await revoke();
      await b.evaluate(
        `(()=>{const send=window.fetch.bind(window);window.fetch=async(u,i)=>{const r=await send(u,i);if(i?.method==="POST")window.responseCode=r.status;return r;};})()`,
      );
      await press(b, "[data-submit]");
      await wait(b, "window.responseCode===403 && !" + el("[data-open]") + ".disabled");
      await press(b, "[data-open]");
      await wait(b, el("[data-action=decline]"));
      return await b.evaluate(
        el("[data-action=decline]") + ".matches(':enabled') && !" + el("[data-retry]"),
      );
    }),
  switchedStorage: (h: Headers, other: Headers) =>
    observe(async (b) => {
      await open(b, h, "/en/account", 390);
      await consent(b, "[data-action=cancel]", true);
      await b.evaluate(
        `(()=>{const send=window.fetch.bind(window);window.fetch=async(u,i)=>{if(i?.method==="POST")throw Error("offline");return send(u,i);};})()`,
      );
      await press(b, "[data-submit]");
      await wait(b, el("[data-retry]"));
      const retained =
        "Object.keys(sessionStorage).some(k=>k.startsWith('hua.delivery.v1.customer.')&&sessionStorage[k].includes('Plans changed'))";
      assert.equal(await b.evaluate(retained), true);
      await b.send("Network.setCookie", {
        name: "hua-customer",
        value: other.cookie.split("=")[1],
        url: acceptanceBase,
        httpOnly: true,
      });
      await b.evaluate(
        "window.dispatchEvent(new StorageEvent('storage',{key:'hua-customer-auth'}))",
      );
      await wait(b, el("[data-open]") + " && !" + el("[data-loaded]"));
      return await b.evaluate(retained);
    }),
  staff: (h: Headers, id: number, restart: () => Promise<void>) =>
    entryBrowserDriver(async (b) => {
      const path = "/business-center?id=" + id;
      await open(b, h, path, 1440);
      await consent(b, "[data-action=itemize]");
      await b.evaluate(`(()=>{const request=window.fetch.bind(window);window.fetch=async(u,i)=>{const r=await request(u,i);
if(i?.method==="POST"&&u==="/api/business/delivery"&&r.ok){window.originalLost=true;sessionStorage.setItem("original",i.body);throw Error("lost");}return r;};})()`);
      await press(b, "[data-submit]");
      await wait(b, el("[data-retry]"));
      await restart();
      await b.send("Page.reload");
      await wait(b, "!window.retry && !window.originalLost && document.readyState==='complete'");
      await wait(b, el("[data-open]"));
      await press(b, "[data-open]");
      await wait(b, el("[data-retry]"));
      await b.evaluate(
        `(()=>{const request=window.fetch.bind(window);window.fetch=(u,i)=>{if(i?.method==="POST")window.retry=i.body;return request(u,i);};})()`,
      );
      await press(b, "[data-retry]");
      await wait(
        b,
        el("[data-progress]") +
          " && window.retry && !" +
          el("[data-retry]") +
          " && !" +
          el("[data-open]") +
          ".disabled",
      );
      assert.equal(
        await b.evaluate("!!window.retry && window.retry===sessionStorage.getItem('original')"),
        true,
      );
    }),
  legacy: (h: Headers, id: number) =>
    entryBrowserDriver(async (b) => {
      await open(b, h, "/en/account", 390);
      assert.equal(await b.evaluate(el("[data-loaded]") + ".dataset.loaded"), String(id));
      assert.equal(await b.evaluate(el("[data-action]")), null);
    }),
  delayed: (h: Headers, change: () => Promise<void>, other?: string) =>
    entryBrowserDriver(async (b) => {
      await open(b, h, "/en/account", 390);
      await b.evaluate(`(()=>{const request=window.fetch.bind(window);window.fetch=async(u,i)=>{const r=await request(u,i);
if(u.includes("/delivery/workspace?")&&!u.includes("verify="))await new Promise(resolve=>window.release=resolve);return r;};})()`);
      await press(b, "[data-open]");
      await wait(b, "window.release");
      await change();
      if (other)
        await b.send("Network.setCookie", {
          name: "hua-customer",
          value: other,
          url: acceptanceBase,
          httpOnly: true,
        });
      await b.evaluate("window.release()");
      await wait(
        b,
        "document.querySelector('[data-delivery]')?.innerText.includes('Access has changed')",
      );
      assert.equal(await b.evaluate(el("[data-loaded]")), null);
    }),
  customer: (h: Headers, id: number) =>
    entryBrowserDriver(async (b) => {
      await open(b, h, "/en/account", 390);
      assert.equal(await b.evaluate(el("[data-loaded]") + ".dataset.loaded"), String(id));
      await consent(b, "[data-action=confirm]");
      await b.evaluate(`(()=>{const request=window.fetch.bind(window);window.calls=[];window.fetch=async(u,i)=>{const r=await request(u,i);
if(i?.method==="POST"&&u.endsWith("/workspace")){window.calls.push(i.body);if(r.ok&&window.calls.length===1)throw Error("lost");}return r;};})()`);
      await press(b, "[data-submit]");
      await wait(b, el("[data-retry]"));
      await press(b, "[data-retry]");
      await wait(
        b,
        el("[data-version=confirmed]") +
          " && window.calls.length===2 && !" +
          el("[data-open]") +
          ".disabled",
      );
      assert.equal(await b.evaluate("window.calls[0]===window.calls[1]"), true);
      const peer = await b.openPeer!();
      await open(peer, h, "/en/account", 1440);
      if (!(await b.evaluate("!!" + el("[data-loaded]")))) {
        await press(b, "[data-open]");
        await wait(b, el("[data-loaded]"));
      }
      await Promise.all([b, peer].map((t) => consent(t, "[data-action=cancel]", true)));
      for (const tab of [b, peer])
        await tab.evaluate(`(()=>{
const send=window.fetch.bind(window);
window.fetch=async(url,init)=>{
if(init?.method!=="POST")return send(url,init);
window.intent=JSON.parse(init.body);
await new Promise(resolve=>window.go=resolve);
const response=await send(url,init);
window.result=response.status;
return response;
};})()`);
      await Promise.all([b, peer].map((t) => press(t, "[data-submit]")));
      await Promise.all([b, peer].map((t) => wait(t, "window.go")));
      assert.equal(await b.evaluate("intent.itemID"), await peer.evaluate("intent.itemID"));
      assert.notEqual(
        await b.evaluate("intent.operationKey"),
        await peer.evaluate("intent.operationKey"),
      );
      await Promise.all([b, peer].map((t) => t.evaluate("window.go()")));
      await Promise.all(
        [b, peer].map((t) =>
          wait(
            t,
            "window.result && !" +
              el("[data-open]") +
              ".disabled && document.querySelectorAll('[data-delivery] [data-status=cancelled]').length===2 && !" +
              el("[data-consent]"),
          ),
        ),
      );
      assert.deepEqual(
        (await Promise.all([b, peer].map((t) => t.evaluate("window.result")))).sort(),
        [200, 409],
      );
      const conflicts = await Promise.all(
        [b, peer].map((t) => t.evaluate("!!" + el("[data-conflict]"))),
      );
      assert.equal(conflicts.filter(Boolean).length, 1);
    }),
};
