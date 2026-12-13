import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import ts from "typescript";
import {
  checkLegacyQuoteFence,
  checkTransferredQuoteScope,
  replayInQuotePanel,
} from "./quote-v3-panel-browser";
import type { Client } from "pg";
import { acceptanceBase, type acceptanceServer } from "./customer-acceptance-server";
import { entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { databaseFingerprints } from "./database-fingerprints";
import { staffQuoteSlot } from "../../src/components/business/quote-v3/recovery";

export async function recoverStaffSave(
  server: Awaited<ReturnType<typeof acceptanceServer>>,
  db: Client,
  actorID: number,
  caseID: number,
  teamID: number,
  operator: Record<string, string>,
  manager: Record<string, string>,
  oversizedBody: string,
  prepareOriginal: () => Promise<string>,
  setManager: (value: boolean) => Promise<void>,
  transfer: {
    otherCaseID: number;
    customerID: number;
    adminID: number;
    headers: Record<string, string>;
    move: (away: boolean) => Promise<void>;
  },
) {
  const slot = JSON.stringify(staffQuoteSlot);
  // Exercise the shipped protocol directly as well as the recovery panel in Chromium.
  const modules = ["recovery", "intent"].map((name) => {
    const tsSource = readFileSync("src/components/business/quote-v3/" + name + ".ts", "utf8");
    const js = ts.transpileModule(tsSource, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    return "(()=>{const exports={};" + js + ";return exports;})()";
  });
  let saved: { case: number; quote: number; duplicate: boolean } | undefined;
  await entryBrowserDriver(async (browser) => {
    const { send, evaluate, until } = browser;
    const open = async (staffID = actorID) => {
      await send("Page.navigate", { url: acceptanceBase + "/business-center?id=" + caseID });
      await until(
        async () =>
          (await evaluate(
            "location.pathname==='/business-center' && document.readyState==='complete'",
          )) === true,
      );
      await evaluate(`(()=>{
        const [lib,intents]=[${modules.join(",")}];
        window.b13Posts=0;
        const request=async(url,init)=>{
          if(init?.method==="POST") window.b13Posts++;
          const r=await fetch(url,init);
          if(url==='/api/business/quotes-v3') window.b13Status=r.status;
          if(url==='/api/business/quotes-v3' && r.ok) window.b13Result=await r.clone().json();
          return r;
        };
        window.inspectIntent=intents.staffIntentVerifier(${staffID},${caseID},request);
        window.b13=lib.createStaffQuoteV3Recovery({
          actorID:${staffID},caseID:${caseID},teamID:${teamID},storage:sessionStorage,request,
          verify:window.inspectIntent
        });
      })()`);
    };
    await send("Network.setExtraHTTPHeaders", { headers: transfer.headers });
    await open(transfer.adminID);
    const original = JSON.parse(oversizedBody);
    const stage = JSON.stringify({
      protocol: "quote-v3",
      action: "stage",
      caseID,
      expectedActorID: transfer.adminID,
      expectedCaseRevision: original.expectedCaseRevision,
      operationKey: original.operationKey,
      stage: "discovery",
      reason: "Original desk team",
    });
    await transfer.move(true);
    const afterTransfer = await databaseFingerprints(db);
    assert.equal(await evaluate("window.b13.submit(" + JSON.stringify(stage) + ")"), false);
    assert.equal(await evaluate("window.b13Posts"), 0);
    assert.equal(await evaluate("sessionStorage.getItem(" + slot + ")"), null);
    assert.deepEqual(await databaseFingerprints(db), afterTransfer);
    await transfer.move(false);
    await checkLegacyQuoteFence(
      browser,
      stage,
      teamID,
      transfer.otherCaseID,
      transfer.headers,
      operator,
    );
    console.log(
      "PASS B13b original desk team survives actual case transfer; admin sends neither private body nor write",
    );
    await send("Network.setExtraHTTPHeaders", { headers: operator });
    await open();
    await checkTransferredQuoteScope(
      browser,
      JSON.stringify({ ...JSON.parse(stage), expectedActorID: actorID }),
      teamID,
      transfer.move,
    );
    await open();
    const beforeLarge = await databaseFingerprints(db);
    assert.equal(await evaluate("window.b13.submit(" + JSON.stringify(oversizedBody) + ")"), false);
    assert.equal(await evaluate("window.b13.snapshot().phase"), "rejected", "expanded contract");
    assert.equal(await evaluate("window.b13Status"), 409);
    assert.equal(await evaluate("sessionStorage.getItem(" + slot + ")"), null);
    assert.deepEqual(await databaseFingerprints(db), beforeLarge);
    console.log(
      "PASS B13b known zero-write expanded contract conflict releases first intent for correction",
    );
    const body = await prepareOriginal();
    const oldPid = server.processID();
    writeFileSync(
      ".local/d4c-drop-response.json",
      JSON.stringify({ path: "/api/business/quotes-v3" }),
      { mode: 0o600 },
    );
    assert.equal(await evaluate("window.b13.submit(" + JSON.stringify(body) + ")"), false);
    assert.equal(
      existsSync(".local/d4c-drop-response.json"),
      false,
      "actual successful write consumed response-loss flag",
    );
    const raw = await evaluate("sessionStorage.getItem(" + slot + ")");
    assert.equal(typeof raw, "string");
    const record = JSON.parse(String(raw));
    assert.equal(record.state, "unknown");
    assert.equal(record.body, body);
    assert.equal(record.operationKey, JSON.parse(body).operationKey);
    assert.doesNotMatch(String(raw), /JWT |COST_ONLY_SECRET/);
    const before = await databaseFingerprints(db);
    await server.restart();
    assert.notEqual(server.processID(), oldPid);
    await send("Network.setExtraHTTPHeaders", { headers: manager });
    await open();
    await until(
      async () =>
        (await evaluate("!!document.querySelector('[aria-label=恢复未决报价]')")) === true,
    );
    assert.equal(
      await evaluate("document.querySelector('[aria-label=恢复未决报价] textarea')===null"),
      true,
    );
    assert.equal(await evaluate("window.b13.check()"), false);
    assert.equal(await evaluate("window.b13.snapshot().body ?? null"), null);
    assert.equal(await evaluate("window.b13.retry()"), false);
    assert.equal(await evaluate("sessionStorage.getItem(" + slot + ")"), raw);
    await send("Network.setExtraHTTPHeaders", { headers: operator });
    await open();
    assert.equal(await evaluate("window.b13.snapshot().body ?? null"), null);
    assert.equal(await evaluate("window.b13.check()"), true);
    assert.equal(await evaluate("window.b13.snapshot().body"), body);
    saved = await replayInQuotePanel(browser, body, String(raw), transfer.customerID);
    assert.equal(await evaluate("sessionStorage.getItem(" + slot + ")"), null);
    assert.equal(saved?.duplicate, true);
    assert.equal(saved?.case, caseID);
    assert.deepEqual(await databaseFingerprints(db), before);
    await setManager(true);
    await send("Network.setExtraHTTPHeaders", { headers: operator });
    await open();
    const privateIntent = JSON.parse(body);
    privateIntent.quote.lines[0].costVersionID = null;
    const privateBody = JSON.stringify(privateIntent);
    const proof = (await evaluate(
      "window.inspectIntent(" +
        JSON.stringify(privateBody) +
        "," +
        teamID +
        ",new AbortController().signal)",
    )) as Record<string, unknown>;
    const protectedRaw = JSON.stringify({
      ...proof,
      protocol: "quote-v3",
      body: privateBody,
      state: "unknown",
      attempt: 1,
    });
    await evaluate("sessionStorage.setItem(" + slot + "," + JSON.stringify(protectedRaw) + ")");
    assert.equal(await evaluate("window.b13.check()"), true);
    await evaluate("window.dispatchEvent(new Event('focus'))");
    const privatePreview = "document.querySelector('[aria-label=恢复未决报价] textarea')";
    await until(async () => (await evaluate(privatePreview + "?.value")) === privateBody);
    await evaluate(`(()=>{
      const request=window.fetch;
      window.fetch=async(url,init)=>{
        const response=await request(url,init);
        if(String(url)==='/api/business/quotes-v3/inspect' && !window.releaseQuoteProof)
          await new Promise(resolve=>{window.releaseQuoteProof=resolve});
        return response;
      };
      window.dispatchEvent(new Event('focus'));
    })()`);
    await until(async () => (await evaluate("typeof window.releaseQuoteProof")) === "function");
    await evaluate("window.dispatchEvent(new Event('blur'))");
    await until(async () => (await evaluate(privatePreview + " === null")) === true);
    await setManager(false);
    await send("Network.setExtraHTTPHeaders", { headers: operator });
    const afterDemotion = await databaseFingerprints(db);
    await evaluate("window.dispatchEvent(new Event('focus'))");
    await until(
      async () =>
        (await evaluate(
          "document.querySelector('[aria-label=恢复未决报价]')?.textContent.includes('暂时无法核验')",
        )) === true,
    );
    assert.equal(await evaluate(privatePreview + " === null"), true);

    await evaluate("window.releaseQuoteProof()");
    await evaluate(
      "new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))",
    );
    assert.equal(await evaluate(privatePreview + " === null"), true);
    const posts = await evaluate("window.b13Posts");
    assert.equal(await evaluate("window.b13.retry()"), false);
    assert.equal(await evaluate("window.b13Posts"), posts);
    assert.equal(await evaluate("window.b13.snapshot().body ?? null"), null);
    assert.equal(await evaluate("sessionStorage.getItem(" + slot + ")"), protectedRaw);
    assert.deepEqual(await databaseFingerprints(db), afterDemotion);
    console.log(
      "PASS B13b real role loss retains protected intent and stops private inspection and write before either POST",
    );
  });
  assert.ok(saved);
  console.log(
    "PASS B13b Chromium original staff body/key survives lost committed 200, reload, account switch and new Next process; signed replay and zero additional writes",
  );
  return saved;
}
