import assert from "node:assert/strict";
import test from "node:test";
import {
  beginAccessDraft,
  validAccessReceipt,
  restoreAccessDraft,
} from "../src/components/customer/access-draft.ts";
import { createAccessRecovery } from "../src/components/customer/access-recovery.ts";
import { cutoverIntegrity } from "../src/components/customer/cutover-draft.ts";
const target = { kind: "inquiry" as const, id: 8 };
const key = "11111111-1111-4111-8111-111111111111";
const preview = () => ({
  customerID: 4,
  legacyLinkID: 7,
  expectedDigest: "a".repeat(64),
  changedCount: 3,
  targets: [
    {
      ...target,
      changedCount: 1,
      viewRemains: false,
      confirmRemains: false,
      confirmCascades: false,
      revisions: { view: 2, confirm: 0 },
    },
    {
      kind: "service-case" as const,
      id: 10,
      changedCount: 2,
      viewRemains: false,
      confirmRemains: false,
      confirmCascades: true,
      revisions: { view: 2, confirm: 2 },
    },
  ],
});
const input = () => ({
  action: "revoke-imported-link",
  expectedActorID: 2,
  customerID: 4,
  legacyLinkID: 7,
  expectedDigest: "a".repeat(64),
  reason: "Fictional reviewed group removal",
});
const receipt = () =>
  preview().targets.map((t) => ({
    customerID: 4,
    target: { kind: t.kind, id: t.id },
    changedCount: t.changedCount,
    revisions: t.revisions,
    replayed: true,
  }));
test("imported draft binds full snapshot and accepts only exact unique receipt array", () => {
  const d = beginAccessDraft(2, 4, target, input(), key, undefined, undefined, preview());
  assert.ok(restoreAccessDraft(JSON.stringify(d), 2, target));
  assert.equal(validAccessReceipt(d, receipt()), true);
  for (const value of [
    null,
    [],
    receipt().slice(1),
    [...receipt(), receipt()[0]],
    receipt().map((t) => ({ ...t, customerID: 5 })),
    receipt().map((t) => ({ ...t, target: { ...t.target, id: 99 } })),
    receipt().map((t) => ({ ...t, revisions: { view: 9, confirm: 0 } })),
  ])
    assert.equal(validAccessReceipt(d, value), false);
  assert.throws(() => beginAccessDraft(2, 4, target, input(), key));
});
test("imported preview rejects malformed identities, duplicate sets, counts and inconsistent impact", async () => {
  const { parseImportedPreview } = await import("../src/components/customer/imported-revoke.ts");
  assert.deepEqual(parseImportedPreview(preview(), 4), preview());
  for (const p of [
    null,
    { ...preview(), customerID: 5 },
    { ...preview(), extra: true },
    { ...preview(), changedCount: 2 },
    { ...preview(), targets: [preview().targets[0], preview().targets[0]] },
    {
      ...preview(),
      targets: preview().targets.map((t) => ({ ...t, confirmRemains: true, viewRemains: false })),
    },
  ])
    assert.equal(parseImportedPreview(p, 4), undefined);
});
async function rig(state = "unknown") {
  const d = beginAccessDraft(2, 4, target, input(), key, undefined, undefined, preview());
  d.cutoverSeal = await cutoverIntegrity(d);
  const s = {
    raw: JSON.stringify({ ...d, state }) as string | null,
    getItem: () => s.raw,
    setItem: (_k: string, v: string) => {
      s.raw = v;
    },
    removeItem: () => {
      s.raw = null;
    },
  };
  let p: unknown = preview(),
    status = 200,
    anchor = 200;
  const calls: { url: string; body?: BodyInit | null }[] = [];
  const r = createAccessRecovery({
    staffID: 2,
    storage: s,
    changed: () => {},
    expired: () => {},
    request: async (url, init) => {
      calls.push({ url, body: init?.body });
      return new Response(
        JSON.stringify(
          init?.method === "POST"
            ? receipt()
            : url.includes("imported-link-preview")
              ? p
              : { docs: [] },
        ),
        { status: init?.method === "POST" ? status : anchor },
      );
    },
  });
  return {
    r,
    s,
    d,
    calls,
    preview: (v: unknown) => {
      p = v;
    },
    status: (v: number) => {
      status = v;
    },
    anchor: (v: number) => {
      anchor = v;
    },
  };
}
test("unknown imported replay preserves original body and key despite changed empty preview", async () => {
  const x = await rig();
  x.preview({ ...preview(), expectedDigest: "b".repeat(64), changedCount: 0, targets: [] });
  await x.r.load(target);
  assert.equal(x.r.snapshot().canRetry, true);
  await x.r.retry();
  assert.equal(x.s.raw, null);
  assert.equal(x.calls.at(-1)?.body, x.d.body);
  assert.ok(x.calls[0].url.includes("resource=grants"));
  assert.ok(x.calls[1].url.includes("legacyLinkID=7"));
});
test("editing drift, mismatched same digest, foreign link and malformed DTO cannot replay", async () => {
  for (const p of [
    { ...preview(), expectedDigest: "b".repeat(64) },
    { ...preview(), targets: preview().targets.map((t) => ({ ...t, id: t.id + 1 })) },
    { ...preview(), legacyLinkID: 9 },
    null,
  ]) {
    const x = await rig("editing");
    x.preview(p);
    await x.r.load(target);
    assert.equal(x.r.snapshot().canRetry, false);
    await x.r.retry();
    assert.equal(x.calls.filter((c) => c.body).length, 0);
    assert.ok(x.s.raw);
  }
});
test("scope denial hides original body, cache tamper blocks, and503 retains original request", async () => {
  const x = await rig();
  x.anchor(404);
  await x.r.load(target);
  assert.equal(x.r.snapshot().draft, undefined);
  assert.ok(x.s.raw);
  const y = await rig();
  y.s.raw = JSON.stringify({
    ...JSON.parse(y.s.raw!),
    imported: { ...preview(), targets: preview().targets.map((t) => ({ ...t, id: t.id + 1 })) },
  });
  await y.r.load(target);
  assert.equal(y.r.snapshot().draft, undefined);
  assert.equal(y.calls.length, 0);
  const z = await rig();
  z.status(503);
  await z.r.load(target);
  await z.r.retry();
  await z.r.refresh();
  await z.r.retry();
  assert.equal(JSON.parse(z.s.raw!).state, "unknown");
  assert.deepEqual(
    z.calls.filter((c) => c.body).map((c) => c.body),
    [z.d.body, z.d.body],
  );
});

test("imported missing seal, invalid body and oversize storage never post", async () => {
  const x = await rig();
  const raw = JSON.parse(x.s.raw!);
  delete raw.cutoverSeal;
  x.s.raw = JSON.stringify(raw);
  await x.r.load(target);
  assert.equal(x.r.snapshot().draft, undefined);
  assert.equal(x.calls.length, 0);
  for (const change of [
    { legacyLinkID: 9 },
    { expectedDigest: "bad" },
    { force: true },
    { reason: "short" },
  ])
    assert.throws(() =>
      beginAccessDraft(
        2,
        4,
        target,
        { ...input(), ...change },
        key,
        undefined,
        undefined,
        preview(),
      ),
    );
  assert.equal(restoreAccessDraft(" ".repeat(48001), 2, target), undefined);
});
test("imported stale result preserves later slot and hide discards late scope", async () => {
  const x = await rig();
  await x.r.load(target);
  let release!: () => void;
  let entered!: () => void;
  const sending = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const y = createAccessRecovery({
    staffID: 2,
    storage: x.s,
    changed: () => {},
    expired: () => {},
    request: async (url, init) => {
      if (init?.method === "POST")
        await new Promise<void>((r) => {
          release = r;
          entered();
        });
      return new Response(
        JSON.stringify(
          init?.method === "POST"
            ? receipt()
            : url.includes("imported-link-preview")
              ? preview()
              : { docs: [] },
        ),
      );
    },
  });
  await y.load(target);
  const waiting = y.retry();
  await sending;
  const newer = JSON.stringify({
    ...JSON.parse(x.s.raw!),
    operationKey: "22222222-2222-4222-8222-222222222222",
  });
  x.s.raw = newer;
  release();
  await waiting;
  assert.equal(x.s.raw, newer);
  assert.equal(y.snapshot().draft, undefined);
  const z = await rig();
  let finish!: (v: Response) => void;
  let scopeEntered!: () => void;
  const scopeReady = new Promise<void>((resolve) => {
    scopeEntered = resolve;
  });
  const hidden = createAccessRecovery({
    staffID: 2,
    storage: z.s,
    changed: () => {},
    expired: () => {},
    request: async () =>
      new Promise<Response>((r) => {
        finish = r;
        scopeEntered();
      }),
  });
  const loading = hidden.load(target);
  await scopeReady;
  hidden.hide();
  finish(new Response(JSON.stringify({ docs: [] })));
  await loading;
  assert.equal(hidden.snapshot().draft, undefined);
  assert.equal(hidden.snapshot().canRetry, false);
});
test("editing imported intent cannot override a known changed preview with the old digest", async () => {
  const x = await rig("editing");
  x.preview({ ...preview(), expectedDigest: "b".repeat(64) });
  await x.r.load(target);
  await x.r.start(
    4,
    { ...input(), reason: "Fictional changed reason for stale scope" },
    undefined,
    undefined,
    preview(),
  );
  assert.equal(x.calls.filter((c) => c.body).length, 0);
});
test("review1 current C preview rejects stale B and preserves original A key", async () => {
  const x = await rig("editing");
  x.preview({ ...preview(), expectedDigest: "c".repeat(64) });
  await x.r.load(target);
  await x.r.start(4, { ...input(), expectedDigest: "b".repeat(64) }, undefined, undefined, {
    ...preview(),
    expectedDigest: "b".repeat(64),
  });
  assert.equal(x.calls.filter((c) => c.body).length, 0);
  assert.equal(JSON.parse(x.s.raw!).operationKey, key);
  assert.equal(JSON.parse(x.s.raw!).body, x.d.body);
});
test("review3 rejects array kinds, multiple inquiries and missing cascade disclosure", async () => {
  const { parseImportedPreview } = await import("../src/components/customer/imported-revoke.ts");
  for (const p of [
    { ...preview(), targets: preview().targets.map((t) => ({ ...t, kind: [t.kind] })) },
    { ...preview(), targets: preview().targets.map((t) => ({ ...t, confirmCascades: false })) },
    {
      ...preview(),
      changedCount: 2,
      targets: [preview().targets[0], { ...preview().targets[0], id: 9 }],
    },
  ])
    assert.equal(parseImportedPreview(p, 4), undefined);
});
test("review1 preserves ordinary editing-to-group replacement compatibility", async () => {
  const x = await rig();
  const grant = beginAccessDraft(
    2,
    4,
    target,
    {
      action: "grant",
      expectedActorID: 2,
      customerID: 4,
      target,
      capability: "view",
      expected: { view: 0, confirm: 0 },
      origin: { kind: "independent" },
      reason: "Fictional reviewed reason",
      evidence: "Fictional verified evidence",
    },
    key,
  );
  x.s.raw = JSON.stringify({ ...grant, state: "editing" });
  await x.r.load(target);
  await x.r.start(4, input(), undefined, undefined, preview());
  assert.equal(x.calls.filter((c) => c.body).length, 1);
});
test("review1 allows fresh different-customer intent after a known rejected group", async () => {
  const x = await rig("editing");
  await x.r.load(target);
  await x.r.start(5, { ...input(), customerID: 5, legacyLinkID: 9 }, undefined, undefined, {
    ...preview(),
    customerID: 5,
    legacyLinkID: 9,
  });
  assert.equal(x.calls.filter((c) => c.body).length, 1);
  assert.equal(JSON.parse(String(x.calls.at(-1)?.body)).customerID, 5);
});
