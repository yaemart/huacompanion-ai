import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { cutoverFixture } from "./customer-cutover-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { entryBodyText, entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { buildCutoverIntent, cutoverIntegrity } from "../../src/components/customer/cutover-draft";
import { beginAccessDraft } from "../../src/components/customer/access-draft";
import {
  accessRecoveryKey,
  createAccessRecovery,
} from "../../src/components/customer/access-recovery";
export async function cutoverRecoveryHTTP(
  p: Payload,
  admin: Staff,
  base: string,
  headers: { admin: Record<string, string>; op: Record<string, string> },
) {
  const f = await cutoverFixture(p, admin, { id: admin.id, headers: new Headers(headers.admin) });
  const target = { kind: "inquiry" as const, id: f.inquiry.id };
  const i = buildCutoverIntent(
    admin.id,
    f.customer.id,
    f.preview,
    "Fictional reviewed cutover",
    [],
  );
  const d = beginAccessDraft(
    admin.id,
    f.customer.id,
    target,
    i.input,
    randomUUID(),
    undefined,
    i.cutover,
  );
  d.cutoverSeal = await cutoverIntegrity(d);
  const original = await p.findGlobal({ slug: "customer-settings" });
  const pool = (p.db as unknown as PostgresAdapter).pool;
  try {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    const before = await databaseFingerprints(pool);
    let raw: string | null = null;
    const posts: string[] = [];
    const observations: { status: number; fingerprint: unknown; slot: string | null }[] = [];
    const engine = createAccessRecovery({
      staffID: admin.id,
      storage: {
        getItem: () => raw,
        setItem: (_k, v) => {
          raw = v;
        },
        removeItem: () => {
          raw = null;
        },
      },
      changed: () => {},
      expired: () => {},
      request: async (url, init) => {
        const slot = raw;
        const r = await fetch(base + url, {
          ...init,
          headers: { ...headers.admin, origin: base, "Content-Type": "application/json" },
        });
        if (init?.method === "POST") {
          posts.push(String(init.body));
          observations.push({
            status: r.status,
            fingerprint: await databaseFingerprints(pool),
            slot,
          });
        }
        return r;
      },
    });
    await engine.load(target);
    await engine.startCutover(f.customer.id, f.preview, "Fictional reviewed cutover", []);
    const saved = JSON.parse(raw!);
    assert.equal(saved.state, "unknown");
    assert.deepEqual(saved.cutover, i.cutover);
    await engine.refresh();
    await engine.retry();
    assert.equal(posts.length, 2);
    assert.equal(posts[0], posts[1]);
    assert.equal(observations.length, 2);
    for (const observation of observations) {
      assert.equal(observation.status, 503);
      assert.deepEqual(observation.fingerprint, before);
      const atSend = JSON.parse(observation.slot!);
      assert.equal(atSend.state, "pending");
      assert.deepEqual(atSend.cutover, i.cutover);
      assert.equal(atSend.cutoverSeal, await cutoverIntegrity(atSend));
    }
    assert.equal(JSON.parse(raw!).operationKey, saved.operationKey);
    engine.dispose();
    const missingAnchor = await fetch(
      base +
        `/api/customer/access?resource=grants&customerID=${f.customer.id}&targetKind=inquiry&targetID=2147483647&expectedActorID=${admin.id}`,
      { headers: headers.admin },
    );
    assert.equal(missingAnchor.status, 404);
    assert.equal(missingAnchor.headers.get("cache-control"), "no-store");
    assert.deepEqual(await databaseFingerprints(pool), before);
    await entryBrowserDriver(async ({ send, evaluate, until, click }) => {
      const key = JSON.stringify(accessRecoveryKey),
        text = () => entryBodyText(evaluate, true);
      await until(async () => (await evaluate("!!document.body")) === true);
      await evaluate("document.body.remove()");
      assert.equal(await text(), "", "Missing body must leave navigation polling pending");
      const receipt = {
        customerID: f.customer.id,
        cutoverID: 10,
        revision: 1,
        importedViews: 2,
        confirmedCases: 0,
        reviewCases: [f.serviceCase!.id],
        replayed: true,
      };
      await send("Page.addScriptToEvaluateOnNewDocument", {
        source: `(()=>{
    const native=fetch.bind(window);window.__cutReplayPosts=[];window.__cutReplayStatuses=[];
    window.fetch=async(...a)=>{const u=String(a[0]),init=a[1]||{};const r=await native(...a);
      window.__cutReplayStatuses.push({u,status:r.status});
      if(init.method==='POST'){const body=JSON.parse(init.body||'{}');if(body.action==='apply-cutover'){
        window.__cutReplayPosts.push(init.body);
        if(window.__cutReplayMode==='loss')throw Error('MOCK response loss');
        if(window.__cutReplayMode==='wrong')return new Response(JSON.stringify({...${JSON.stringify(receipt)},reviewCases:[2147483647]}),{status:200});
        if(window.__cutReplayMode==='success'||window.__cutReplayMode==='track')return new Response(JSON.stringify(${JSON.stringify(receipt)}),{status:200});
      }}
      if(u.includes('cutover-preview')){
       if(['track','wrong-track'].includes(window.__cutReplayMode))return new Response(JSON.stringify({...${JSON.stringify(f.preview)},
         links:[],cases:[],reviewCases:[],baselineDigest:'c'.repeat(64),
         blocked:[{code:'track-conflict',referenceID:window.__cutReplayMode==='wrong-track'?${f.customer.id}+1000:${f.customer.id}}]}),{status:200});
       if(window.__cutReplayMode==='hold')return new Promise(resolve=>{window.__cutReplayRelease=()=>resolve(r);});
      }return r;
    };})()`,
      });
      const rawRecord = () => JSON.stringify({ ...d, state: "unknown" });
      async function open(record = rawRecord(), id = f.inquiry.id) {
        await send("Network.setExtraHTTPHeaders", { headers: headers.admin });
        await send("Page.navigate", { url: base + "/business-center?inquiryID=" + f.inquiry.id });
        await until(async () => (await evaluate("!!document.querySelector('h1')")) === true);
        await evaluate(`sessionStorage.setItem(${key},${JSON.stringify(record)})`);
        await send("Page.navigate", { url: base + "/business-center?inquiryID=" + id });
      }
      async function body() {
        await until(
          async () =>
            (await evaluate("document.querySelector('[aria-label=原授权请求]')?.value")) === d.body,
        );
      }
      const record = async () =>
        JSON.parse(String(await evaluate(`sessionStorage.getItem(${key})`)));
      async function group(name: string, run: () => Promise<void>) {
        await open();
        try {
          await run();
        } catch (e) {
          mkdirSync(".local/d3a2i2", { recursive: true });
          writeFileSync(
            ".local/d3a2i2/failure.json",
            JSON.stringify(
              {
                name,
                text: await text(),
                statuses: await evaluate("window.__cutReplayStatuses"),
                record: await record(),
              },
              null,
              2,
            ),
          );
          throw e;
        }
        assert.deepEqual(await databaseFingerprints(pool), before);
        console.log("PASS D3a2i2 browser " + name);
      }
      await group("actual503 original body/key/metadata survives retry and reload", async () => {
        await body();
        await evaluate(
          "[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='按原请求重试').focus()",
        );
        assert.equal(await evaluate("document.activeElement?.textContent.trim()"), "按原请求重试");
        await send("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
          text: "\r",
        });
        await send("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
        });
        await until(async () => (await text()).includes("操作未获确认"));
        assert.equal((await record()).body, d.body);
        assert.equal((await record()).operationKey, d.operationKey);
        assert.deepEqual((await record()).cutover, d.cutover);
        assert.equal(
          await evaluate(
            'window.__cutReplayStatuses.some(x=>x.u==="/api/customer/access"&&x.status===503)',
          ),
          true,
        );
        await send("Page.reload");
        await body();
        await click("按原请求重试");
        await until(async () => (await text()).includes("操作未获确认"));
        assert.equal(
          await evaluate(`window.__cutReplayPosts[0]===${JSON.stringify(d.body)}`),
          true,
        );
        for (const width of [1440, 390]) {
          await send("Emulation.setDeviceMetricsOverride", {
            width,
            height: 1000,
            deviceScaleFactor: 1,
            mobile: false,
          });
          assert.equal(await evaluate("document.documentElement.scrollWidth<=innerWidth"), true);
          const shot = await send("Page.captureScreenshot", { format: "png" });
          mkdirSync(".local/d3a2i2", { recursive: true });
          writeFileSync(
            ".local/d3a2i2/recovery-" + width + ".png",
            Buffer.from(shot.data!, "base64"),
          );
        }
      });
      await group("review3 corrupt original inquiry ID remains closed across reload", async () => {
        const corrupt = structuredClone(d);
        corrupt.cutover!.inquiryIDs = [f.inquiry.id + 1000];
        const raw = JSON.stringify({ ...corrupt, state: "unknown" });
        await open(raw);
        await until(async () => (await text()).includes("原操作身份与范围暂不可核验"));
        assert.equal(await evaluate("!!document.querySelector('[aria-label=原授权请求]')"), false);
        assert.equal(await evaluate(`sessionStorage.getItem(${key})`), raw);
        assert.equal(await evaluate("window.__cutReplayPosts.length"), 0);
      });
      await group("review4 wrong-account track conflict cannot enable retry", async () => {
        await body();
        await evaluate("window.__cutReplayMode='wrong-track'");
        await click("安全刷新");
        await until(async () => (await text()).includes("原操作身份与范围暂不可核验"));
        assert.equal(await evaluate("!!document.querySelector('[aria-label=原授权请求]')"), false);
        assert.equal((await record()).operationKey, d.operationKey);
        assert.equal(await evaluate("window.__cutReplayPosts.length"), 0);
      });
      await group("legacy snapshot absent is readonly with disabled native retry", async () => {
        const legacy = { ...d };
        delete legacy.cutover;
        delete legacy.cutoverSeal;
        await open(JSON.stringify({ ...legacy, state: "unknown" }));
        await body();
        assert.match(await text(), /缺少原覆盖快照/);
        assert.equal(
          await evaluate(
            "[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='按原请求重试').disabled",
          ),
          true,
        );
        await evaluate(
          "[...document.querySelectorAll('button')].find(x=>x.textContent.trim()==='按原请求重试').focus()",
        );
        await send("Input.dispatchKeyEvent", {
          type: "keyDown",
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
        });
        await send("Input.dispatchKeyEvent", {
          type: "keyUp",
          key: "Enter",
          code: "Enter",
          windowsVirtualKeyCode: 13,
        });
        assert.equal(await evaluate("window.__cutReplayPosts.length"), 0);
        assert.equal((await record()).operationKey, d.operationKey);
      });
      await group(
        "MOCK wrong exact receipt retains unknown then matching replay clears it",
        async () => {
          await body();
          await evaluate("window.__cutReplayMode='wrong'");
          await click("按原请求重试");
          await until(async () => (await text()).includes("操作未获确认"));
          assert.equal((await record()).operationKey, d.operationKey);
          assert.deepEqual((await record()).cutover, d.cutover);
          await evaluate("window.__cutReplayMode='success'");
          await click("按原请求重试");
          await until(async () => (await evaluate(`sessionStorage.getItem(${key})`)) === null);
        },
      );
      await group("MOCK loss then completed track conflict replays only original key", async () => {
        await body();
        await evaluate("window.__cutReplayMode='loss'");
        await click("按原请求重试");
        await until(async () => (await text()).includes("操作未获确认"));
        await evaluate("window.__cutReplayMode='track'");
        await click("安全刷新");
        await body();
        await click("按原请求重试");
        await until(async () => (await evaluate(`sessionStorage.getItem(${key})`)) === null);
        assert.deepEqual(await evaluate("window.__cutReplayPosts"), [d.body, d.body]);
      });
      await group("actual anchor404 hides body and retains exact original record", async () => {
        const missing = 2147483647;
        const missingDraft = {
          ...d,
          target: { kind: "inquiry" as const, id: missing },
          state: "unknown" as const,
        };
        missingDraft.cutoverSeal = await cutoverIntegrity(missingDraft);
        const raw = JSON.stringify(missingDraft);
        await open(raw, missing);
        await until(
          async () =>
            (await evaluate(
              `window.__cutReplayStatuses.some(x => x.status === 404 && (
                (x.u.includes('resource=grants') && x.u.includes('targetID=2147483647')) ||
                (x.u.includes('resource=inquiry-context') && x.u.includes('inquiryID=2147483647'))))`,
            )) === true,
        );
        assert.equal(await evaluate("!!document.querySelector('[aria-label=原授权请求]')"), false);
        assert.equal(await evaluate(`sessionStorage.getItem(${key})`), raw);
      });
      await group("late preview after blur cannot reveal body until fresh reauth", async () => {
        await body();
        await evaluate("window.__cutReplayMode='hold'");
        await click("安全刷新");
        await until(
          async () => (await evaluate("typeof window.__cutReplayRelease==='function'")) === true,
        );
        await evaluate(
          "window.dispatchEvent(new Event('blur'));window.__cutReplayMode='native';window.__cutReplayRelease()",
        );
        assert.equal(await evaluate("!!document.querySelector('[aria-label=原授权请求]')"), false);
        await evaluate("window.dispatchEvent(new Event('focus'))");
        await body();
        assert.equal((await record()).operationKey, d.operationKey);
        assert.equal(await evaluate("window.__cutReplayPosts.length"), 0);
      });
      await group("real changed employee403 removes old body and original key only", async () => {
        await body();
        await send("Network.setExtraHTTPHeaders", { headers: headers.op });
        await click("安全刷新");
        await until(async () => (await text()).includes("登录身份已失效"));
        assert.equal(await evaluate("!!document.querySelector('[aria-label=原授权请求]')"), false);
        assert.equal(await evaluate("window.__cutReplayStatuses.some(x=>x.status===403)"), true);
        assert.equal(await evaluate(`sessionStorage.getItem(${key})`), null);
      });
      await send("Network.setExtraHTTPHeaders", { headers: headers.admin });
      await evaluate(`sessionStorage.removeItem(${key})`);
    });
    console.log("PASS D3a2i2 actual bridge503/zero writes and readonly legacy recovery");
  } finally {
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: original.enabled } });
  }
}
