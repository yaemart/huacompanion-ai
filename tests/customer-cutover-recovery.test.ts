import assert from "node:assert/strict";
import test from "node:test";
import { buildCutoverIntent, cutoverIntegrity } from "../src/components/customer/cutover-draft.ts";
import {
  beginAccessDraft,
  restoreAccessDraft,
  validAccessReceipt,
} from "../src/components/customer/access-draft.ts";
import { createAccessRecovery } from "../src/components/customer/access-recovery.ts";
const target = { kind: "inquiry" as const, id: 8 };
const key = "11111111-1111-4111-8111-111111111111";
const preview = () => ({
  customerID: 4,
  expectedTrack: "legacy" as const,
  baselineDigest: "a".repeat(64),
  asOf: "2026-12-02T00:00:00.000Z",
  links: [
    {
      legacyLinkID: 1,
      sourceDigest: "b".repeat(64),
      inquiryID: 8,
      caseIDs: [10, 11],
      conversationID: null,
      messageState: "unavailable" as const,
    },
  ],
  cases: [10, 11],
  reviewCases: [10, 11],
  blocked: [],
});
const intent = () =>
  buildCutoverIntent(2, 4, preview(), "Fictional full conversion review", [
    { caseID: 10, evidence: "Fictional representative evidence" },
  ]);
const fixtureDraft = (() => {
  const i = intent();
  return beginAccessDraft(2, 4, target, i.input, key, undefined, i.cutover);
})();
fixtureDraft.cutoverSeal = await cutoverIntegrity(fixtureDraft);
const draft = () => structuredClone(fixtureDraft);
const receipt = {
  customerID: 4,
  cutoverID: 2,
  revision: 1,
  importedViews: 3,
  confirmedCases: 1,
  reviewCases: [11],
  replayed: true,
};
const response = (v: unknown, status = 200) => new Response(JSON.stringify(v), { status });
function rig(raw = JSON.stringify({ ...draft(), state: "unknown" })) {
  const storage = {
    raw: raw as string | null,
    getItem: () => storage.raw,
    setItem: (_k: string, v: string) => {
      storage.raw = v;
    },
    removeItem: () => {
      storage.raw = null;
    },
  };
  const calls: { url: string; body?: BodyInit | null }[] = [];
  let value: unknown = preview(),
    post = () => Promise.resolve(response(receipt)),
    anchor = 200;
  const r = createAccessRecovery({
    staffID: 2,
    storage,
    changed: () => {},
    expired: () => {},
    request: async (url, init) => {
      calls.push({ url, body: init?.body });
      if (init?.method === "POST") return post();
      return url.includes("cutover-preview") ? response(value) : response({ docs: [] }, anchor);
    },
  });
  return {
    r,
    storage,
    calls,
    preview: (v: unknown) => {
      value = v;
    },
    anchor: (s: number) => {
      anchor = s;
    },
    post: (f: typeof post) => {
      post = f;
    },
  };
}
test("cutover bridge freezes compact exact coverage without generating an operation key", () => {
  const i = intent();
  assert.deepEqual(i.cutover, {
    version: 1,
    customerID: 4,
    baselineDigest: "a".repeat(64),
    inquiryIDs: [8],
    caseIDs: [10, 11],
    importedViews: 3,
    reviewCases: [11],
  });
  assert.equal(Object.hasOwn(i.input, "operationKey"), false);
  assert.ok(restoreAccessDraft(JSON.stringify(draft()), 2, target));
  assert.ok(validAccessReceipt(draft(), receipt));
  for (const v of [
    { ...receipt, reviewCases: [12] },
    { ...receipt, importedViews: 4 },
    { ...receipt, confirmedCases: 0 },
    { ...receipt, customerID: 5 },
    { ...receipt, extra: 1 },
  ])
    assert.equal(validAccessReceipt(draft(), v), false);
  for (const p of [
    { ...preview(), blocked: [{ code: "capacity", referenceID: 4 }] },
    { ...preview(), cases: [10] },
    { ...preview(), customerID: 5 },
  ])
    assert.throws(() => buildCutoverIntent(2, 4, p, "Fictional reason", []));
});
test("cutover metadata cannot silently downgrade or outgrow the original slot", () => {
  const d = draft();
  for (const cutover of [
    { ...d.cutover, reviewCases: [12] },
    { ...d.cutover, baselineDigest: "c".repeat(64) },
    { ...d.cutover, customerID: 5 },
    { ...d.cutover, version: 2 },
    { ...d.cutover, caseIDs: [10, 10] },
    { ...d.cutover, extra: 1 },
  ])
    assert.equal(restoreAccessDraft(JSON.stringify({ ...d, cutover }), 2, target), undefined);
  assert.throws(() =>
    beginAccessDraft(
      2,
      4,
      target,
      { ...intent().input, reason: "x".repeat(48000) },
      key,
      undefined,
      intent().cutover,
    ),
  );
});
test("old cutover remains readable but cannot retry or accept a weak receipt", async () => {
  const d = draft();
  delete d.cutover;
  delete d.cutoverSeal;
  const raw = JSON.stringify({ ...d, state: "unknown" });
  const x = rig(raw);
  assert.ok(restoreAccessDraft(raw, 2, target));
  assert.equal(validAccessReceipt(d, receipt), false);
  await x.r.load(target);
  assert.equal(x.r.snapshot().draft?.body, d.body);
  assert.equal(x.r.snapshot().canRetry, false);
  await x.r.retry();
  assert.equal(x.calls.filter((c) => c.body).length, 0);
  assert.equal(JSON.parse(x.storage.raw!).operationKey, key);
});
test("cutover reauthenticates page anchor and strict preview before showing original body", async () => {
  for (const status of [403, 404, 503]) {
    const x = rig();
    x.anchor(status);
    await x.r.load(target);
    assert.equal(x.r.snapshot().draft, undefined);
    await x.r.retry();
    assert.equal(x.calls.filter((c) => c.body).length, 0);
  }
  for (const p of [
    { customerID: 4 },
    { ...preview(), cases: [10] },
    {
      ...preview(),
      cases: [10, 12],
      reviewCases: [10, 12],
      links: [{ ...preview().links[0], caseIDs: [10, 12] }],
    },
  ]) {
    const x = rig();
    x.preview(p);
    await x.r.load(target);
    assert.equal(x.r.snapshot().draft, undefined);
    await x.r.retry();
    assert.equal(x.calls.filter((c) => c.body).length, 0);
  }
});
test("MOCK unknown replays original bytes after baseline change or completed track conflict", async () => {
  for (const p of [
    { ...preview(), baselineDigest: "c".repeat(64) },
    {
      ...preview(),
      links: [],
      cases: [],
      reviewCases: [],
      blocked: [{ code: "track-conflict", referenceID: 4 }],
    },
  ]) {
    const x = rig();
    x.preview(p);
    await x.r.load(target);
    assert.equal(x.r.snapshot().canRetry, true);
    await x.r.retry();
    assert.equal(x.calls.find((c) => c.body)?.body, draft().body);
    assert.equal(x.storage.raw, null);
  }
});
test("MOCK wrong exact receipt and409 retain original intent and metadata", async () => {
  for (const [v, status] of [
    [{ ...receipt, reviewCases: [12] }, 200],
    [{}, 409],
    [{}, 503],
  ] as const) {
    const x = rig();
    x.post(async () => response(v, status));
    await x.r.load(target);
    await x.r.retry();
    const saved = JSON.parse(x.storage.raw!);
    assert.equal(saved.body, draft().body);
    assert.equal(saved.operationKey, key);
    assert.deepEqual(saved.cutover, draft().cutover);
    assert.equal(saved.state, "unknown");
  }
});
test("cutover bridge persists before sending and failed storage sends nothing", async () => {
  const x = rig();
  x.storage.raw = null;
  await x.r.load(target);
  let atSend: string | null = null;
  x.post(async () => {
    atSend = x.storage.raw;
    return response({}, 503);
  });
  await x.r.startCutover(4, preview(), "Fictional full conversion review", [
    { caseID: 10, evidence: "Fictional representative evidence" },
  ]);
  assert.equal(JSON.parse(atSend!).state, "pending");
  assert.deepEqual(JSON.parse(atSend!).cutover, intent().cutover);
  assert.equal(JSON.parse(atSend!).cutoverSeal, await cutoverIntegrity(JSON.parse(atSend!)));
  assert.equal(x.calls.filter((c) => c.body).length, 1);
  const y = rig();
  y.storage.raw = null;
  await y.r.load(target);
  y.storage.setItem = () => {
    throw Error("storage failure");
  };
  await y.r.startCutover(4, preview(), "Fictional full conversion review", []);
  assert.equal(y.calls.filter((c) => c.body).length, 0);
});
test("legacy editing cutover cannot be replaced by the new bridge", async () => {
  const d = draft();
  delete d.cutover;
  delete d.cutoverSeal;
  const x = rig(JSON.stringify({ ...d, state: "editing" }));
  await x.r.load(target);
  await x.r.startCutover(4, preview(), "Fictional new reason", []);
  assert.equal(x.calls.filter((c) => c.body).length, 0);
  assert.equal(JSON.parse(x.storage.raw!).operationKey, key);
});
test("same original body cannot reuse key with a different coverage manifest", async () => {
  const x = rig(JSON.stringify({ ...draft(), state: "editing" }));
  await x.r.load(target);
  const p = {
    ...preview(),
    cases: [10, 12],
    reviewCases: [10, 12],
    links: [{ ...preview().links[0], caseIDs: [10, 12] }],
  };
  await x.r.startCutover(4, p, "Fictional full conversion review", [
    { caseID: 10, evidence: "Fictional representative evidence" },
  ]);
  assert.equal(x.calls.filter((c) => c.body).length, 0);
  assert.deepEqual(JSON.parse(x.storage.raw!).cutover, draft().cutover);
});
test("fresh explicit intent after a known conflict is distinct from unknown replay", async () => {
  for (const state of ["editing", "unknown"]) {
    const x = rig(JSON.stringify({ ...draft(), state }));
    const p = { ...preview(), baselineDigest: "c".repeat(64) };
    x.preview(p);
    await x.r.load(target);
    await x.r.startCutover(4, p, "Fictional explicitly reviewed new scope", []);
    assert.equal(x.calls.filter((c) => c.body).length, state === "editing" ? 1 : 0);
  }
});
test("a newer manifest-only cache change cannot be cleared by a late matching receipt", async () => {
  const x = rig();
  await x.r.load(target);
  const newer = JSON.stringify({
    ...draft(),
    state: "unknown",
    cutover: { ...draft().cutover, caseIDs: [10, 12], reviewCases: [12] },
  });
  x.post(async () => {
    x.storage.raw = newer;
    return response(receipt);
  });
  await x.r.retry();
  assert.equal(x.storage.raw, newer);
  assert.equal(x.r.snapshot().draft, undefined);
  assert.equal(x.r.snapshot().confirmation, 0);
});
test("valid large conversion is rejected before exceeding original body limit", () => {
  const ids = Array.from({ length: 10 }, (_, i) => 100 + i),
    p = {
      ...preview(),
      cases: ids,
      reviewCases: ids,
      links: [{ ...preview().links[0], caseIDs: ids }],
    };
  const i = buildCutoverIntent(
    2,
    4,
    p,
    "Fictional reason",
    ids.map((caseID) => ({ caseID, evidence: "x".repeat(2000) })),
  );
  assert.throws(() => beginAccessDraft(2, 4, target, i.input, key, undefined, i.cutover));
  assert.equal(restoreAccessDraft(" ".repeat(48001), 2, target), undefined);
});
test("review1 stale instance cannot downgrade unknown or overwrite it on reload", async () => {
  const a = rig(JSON.stringify({ ...draft(), state: "editing" })),
    b = rig(JSON.stringify({ ...draft(), state: "editing" }));
  b.storage.getItem = () => a.storage.raw;
  b.storage.setItem = (_k, v) => {
    a.storage.raw = v;
  };
  b.storage.removeItem = () => {
    a.storage.raw = null;
  };
  await a.r.load(target);
  await b.r.load(target);
  a.post(async () => response({}, 503));
  await a.r.retry();
  const unknown = a.storage.raw;
  b.post(async () => response({}, 409));
  await b.r.retry();
  assert.equal(b.calls.filter((c) => c.body).length, 0);
  assert.equal(a.storage.raw, unknown);
  assert.equal(b.r.prepareReload(), false);
  assert.equal(a.storage.raw, unknown);
});
test("review1 late409 cannot downgrade a newer unknown state", async () => {
  const x = rig(JSON.stringify({ ...draft(), state: "editing" }));
  await x.r.load(target);
  x.post(async () => {
    x.storage.raw = JSON.stringify({ ...draft(), state: "unknown" });
    return response({}, 409);
  });
  await x.r.retry();
  assert.equal(JSON.parse(x.storage.raw!).state, "unknown");
  assert.equal(x.r.snapshot().locked, true);
});
test("review2 current blocked preview cannot be replaced with a stale unblocked one", async () => {
  const x = rig(JSON.stringify({ ...draft(), state: "editing" }));
  x.preview({
    ...preview(),
    links: [],
    cases: [],
    reviewCases: [],
    blocked: [{ code: "track-conflict", referenceID: 4 }],
  });
  await x.r.load(target);
  await x.r.startCutover(4, preview(), "Fictional changed reason", []);
  assert.equal(x.calls.filter((c) => c.body).length, 0);
  assert.equal(JSON.parse(x.storage.raw!).operationKey, key);
  const fresh = { ...preview(), baselineDigest: "c".repeat(64) };
  x.preview(fresh);
  await x.r.refresh();
  await x.r.startCutover(4, fresh, "Fictional changed reason", []);
  assert.equal(x.calls.filter((c) => c.body).length, 1);
});
test("review3 single valid ID corruption before reload cannot clear the original key", async () => {
  const d = draft();
  d.cutover!.inquiryIDs = [9];
  const raw = JSON.stringify({ ...d, state: "unknown" }),
    x = rig(raw);
  x.preview({
    ...preview(),
    links: [],
    cases: [],
    reviewCases: [],
    blocked: [{ code: "track-conflict", referenceID: 4 }],
  });
  await x.r.load(target);
  await x.r.retry();
  assert.equal(x.r.snapshot().draft, undefined);
  assert.equal(x.calls.filter((c) => c.body).length, 0);
  assert.equal(x.storage.raw, raw);
  assert.equal(x.r.snapshot().confirmation, 0);
});
test("review4 wrong-account and null track conflict references fail closed", async () => {
  for (const referenceID of [7, null]) {
    const x = rig();
    x.preview({
      ...preview(),
      links: [],
      cases: [],
      reviewCases: [],
      blocked: [{ code: "track-conflict", referenceID }],
    });
    await x.r.load(target);
    assert.equal(x.r.snapshot().draft, undefined);
    await x.r.retry();
    assert.equal(x.calls.filter((c) => c.body).length, 0);
    assert.equal(JSON.parse(x.storage.raw!).operationKey, key);
  }
});
test("review3 integrity preparation is exclusive and loses authority after blur", async () => {
  const x = rig();
  x.storage.raw = null;
  await x.r.load(target);
  const pending = x.r.startCutover(4, preview(), "Fictional reason", []);
  assert.equal(x.r.snapshot().busy, true);
  assert.equal(x.r.prepareReload(), false);
  const second = x.r.startCutover(4, preview(), "Fictional second reason", []);
  x.r.hide();
  await Promise.all([pending, second]);
  assert.equal(x.calls.filter((c) => c.body).length, 0);
  assert.equal(x.storage.raw, null);
  await x.r.refresh();
  assert.equal(x.r.snapshot().busy, false);
  assert.equal(x.r.snapshot().locked, false);
});
test("review3 missing or modified integrity never downgrades into legacy recovery", async () => {
  for (const seal of [undefined, "c".repeat(64)]) {
    const d = draft();
    if (seal) d.cutoverSeal = seal;
    else delete d.cutoverSeal;
    const raw = JSON.stringify({ ...d, state: "unknown" }),
      x = rig(raw);
    await x.r.load(target);
    await x.r.retry();
    assert.equal(x.calls.filter((c) => c.body).length, 0);
    assert.equal(x.r.snapshot().draft, undefined);
    assert.equal(x.storage.raw, raw);
  }
});
test("review1 malformed later state is preserved instead of converted back to editing", async () => {
  for (const state of [null, "", 0]) {
    const x = rig(JSON.stringify({ ...draft(), state: "editing" }));
    await x.r.load(target);
    const raw = JSON.stringify({ ...draft(), state });
    x.post(async () => {
      x.storage.raw = raw;
      return response({}, 409);
    });
    await x.r.retry();
    assert.equal(x.storage.raw, raw);
    assert.equal(x.r.snapshot().locked, true);
  }
});
