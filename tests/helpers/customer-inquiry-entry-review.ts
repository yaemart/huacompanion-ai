import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { entryBrowserDriver } from "./inquiry-entry-browser-driver";
import { beginAccessDraft } from "../../src/components/customer/access-draft";
import { accessRecoveryKey } from "../../src/components/customer/access-recovery";
import { databaseFingerprints } from "./database-fingerprints";
type Driver = Parameters<Parameters<typeof entryBrowserDriver>[0]>[0];
export async function inquiryEntryReview(
  d: Driver,
  f: {
    p: Payload;
    admin: Staff;
    operator: Staff;
    base: string;
    headers: Record<string, string>;
    inquiry: { id: number; reference: string };
    customerID: number;
    email: string;
  },
) {
  const { p, admin, operator, base, inquiry } = f,
    { send, evaluate, until, click } = d;
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const b = await p.create({
    collection: "inquiries",
    req: { user: { ...admin, collection: "staff" } },
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Fictional review B",
      email: "review-b@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
      team: operator.team,
      owner: operator.id,
    },
  });
  const targets = async () =>
    ((await send("Target.getTargets")) as unknown as { targetInfos: { targetId: string }[] })
      .targetInfos;
  const originalTargets = new Set((await targets()).map((t) => t.targetId));
  const text = async () => String(await evaluate("document.body.innerText")),
    key = JSON.stringify(accessRecoveryKey);
  const path = base + "/business-center?inquiryID=" + inquiry.id;
  const record = async () => JSON.parse(String(await evaluate(`sessionStorage.getItem(${key})`)));
  const open = async (url = path) => {
    await send("Network.setExtraHTTPHeaders", { headers: f.headers });
    await send("Page.bringToFront");
    await send("Page.navigate", { url });
    await until(
      async () =>
        (await evaluate("location.href")) === url &&
        (await evaluate("document.readyState")) === "complete",
    );
  };
  const reset = async () => {
    await open();
    await evaluate(`sessionStorage.removeItem(${key})`);
    await open();
    await until(
      async () => (await evaluate("!!document.querySelector('input[type=email]')")) === true,
    );
  };
  const stored = () => {
    const target = { kind: "inquiry" as const, id: inquiry.id };
    return {
      ...beginAccessDraft(
        operator.id,
        f.customerID,
        target,
        {
          action: "grant",
          expectedActorID: operator.id,
          customerID: f.customerID,
          target,
          capability: "view",
          expected: { view: 0, confirm: 0 },
          origin: { kind: "independent" },
          reason: "Fictional review original reason",
          evidence: "Fictional review original evidence",
        },
        randomUUID(),
      ),
      state: "unknown",
    };
  };
  const save = async () => {
    const original = stored();
    await evaluate(`sessionStorage.setItem(${key},${JSON.stringify(JSON.stringify(original))})`);
    return original;
  };
  const waitRef = () => until(async () => (await text()).includes(inquiry.reference));
  const input = async (email: string) => {
    await evaluate("document.querySelector('input[type=email]').focus()");
    await send("Input.insertText", { text: email });
  };
  const errors: unknown[] = [];
  async function test(name: string, run: () => Promise<void>) {
    try {
      await reset();
      await run();
      console.log("PASS D3a2h final " + name);
    } catch (e) {
      errors.push(e);
      mkdirSync(".local/d3a2h", { recursive: true });
      writeFileSync(
        ".local/d3a2h/review-" + errors.length + ".json",
        JSON.stringify(
          {
            name,
            text: await text(),
            url: await evaluate("location.href"),
            record: await record(),
          },
          null,
          2,
        ),
      );
      console.error("FAIL D3a2h final " + name + ": " + String(e));
    } finally {
      for (const t of await targets())
        if (!originalTargets.has(t.targetId))
          await send("Target.closeTarget", { targetId: t.targetId });
      await send("Page.bringToFront");
      await pool.query("UPDATE inquiries SET owner_id=$2 WHERE id=$1", [inquiry.id, operator.id]);
      await pool.query("UPDATE inquiries SET owner_id=$2 WHERE id=$1", [b.id, operator.id]);
    }
  }
  await test("review1 real CMS navigation retains A request while entering B", async () => {
    const original = await save();
    await open(base + "/admin/collections/inquiries/" + b.id);
    const selector = `a[href="/business-center?inquiryID=${b.id}"]`;
    await until(
      async () =>
        (await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`)) === true,
    );
    await evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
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
    await until(async () => (await evaluate("location.search")) === "?inquiryID=" + b.id);
    await until(async () => (await text()).includes("恢复记录与当前目标不符"));
    assert.equal((await record()).body, original.body);
    assert.equal((await record()).operationKey, original.operationKey);
    assert.equal(
      await evaluate("!!document.querySelector('input[type=email]')?.closest('[inert]')"),
      true,
    );
    assert.equal(await evaluate("window.__entryPosts.length"), 0);
  });
  await test("review2 actual lookup404 withdraws lost scope and private email", async () => {
    await input(f.email);
    await pool.query("UPDATE inquiries SET owner_id=NULL WHERE id=$1", [inquiry.id]);
    const before = await databaseFingerprints(pool);
    await click("核验客户");
    await until(
      async () =>
        (await evaluate(
          "window.__entryStatuses.some(x=>x.url==='/api/customer/access'&&x.status===404)",
        )) === true,
    );
    await until(
      async () =>
        !(await text()).includes(inquiry.reference) &&
        (await evaluate("!!document.querySelector('input[type=email]')")) === false,
    );
    assert.deepEqual(await databaseFingerprints(pool), before);
  });
  await test("review2 absent account rechecks current context and permits clean retry", async () => {
    await input("missing-" + randomUUID() + "@example.invalid");
    await click("核验客户");
    await until(
      async () =>
        (await evaluate(
          "window.__entryStatuses.some(x=>x.url==='/api/customer/access'&&x.status===404)",
        )) === true,
    );
    await until(
      async () => (await evaluate("document.querySelector('input[type=email]')?.value")) === "",
    );
    await waitRef();
    await input(f.email);
    await click("核验客户");
    await until(async () => (await text()).includes("当前页无授权来源"));
  });
  await test("review3 blocked recheck reloads original record and revalidates restored scope", async () => {
    const original = await save();
    await open();
    await until(
      async () => (await evaluate("!!document.querySelector('[aria-label=原授权请求]')")) === true,
    );
    await pool.query("UPDATE inquiries SET owner_id=NULL WHERE id=$1", [inquiry.id]);
    await click("重新核对咨询");
    await until(async () => (await text()).includes("咨询不可用"));
    await pool.query("UPDATE inquiries SET owner_id=$2 WHERE id=$1", [inquiry.id, operator.id]);
    await click("重新核对咨询");
    await waitRef();
    await until(
      async () => (await evaluate("!!document.querySelector('[aria-label=原授权请求]')")) === true,
    );
    assert.equal((await record()).body, original.body);
    assert.equal((await record()).operationKey, original.operationKey);
    assert.equal(await evaluate("window.__entryPosts.length"), 0);
  });
  await test("review4 inaccessible B preserves minimal A navigation then rechecks A", async () => {
    const original = await save();
    await pool.query("UPDATE inquiries SET owner_id=NULL WHERE id=$1", [b.id]);
    await open(base + "/business-center?inquiryID=" + b.id);
    await until(async () => (await text()).includes("咨询不可用"));
    await until(
      async () =>
        (await evaluate(
          "!!document.querySelector('a[href=\"/business-center?access=inquiry&recoverInquiry=" +
            inquiry.id +
            "\"]')",
        )) === true,
    );
    assert.equal(await evaluate("!!document.querySelector('[aria-label=原授权请求]')"), false);
    await click("返回原授权目标恢复");
    await until(
      async () => (await evaluate("!!document.querySelector('[aria-label=原授权请求]')")) === true,
    );
    assert.equal((await record()).body, original.body);
    assert.equal((await record()).operationKey, original.operationKey);
  });
  await reset();
  if (errors.length) throw new AggregateError(errors, "D3a2h final review regressions");
}
