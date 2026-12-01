import assert from "node:assert/strict";
import test from "node:test";
import { beginAccessDraft } from "../src/components/customer/access-draft.ts";
const target = { kind: "service-case" as const, id: 8 };
const key = "11111111-1111-4111-8111-111111111111";
const input = {
  action: "grant",
  expectedActorID: 2,
  customerID: 4,
  target,
  capability: "view",
  expected: { view: 0, confirm: 0 },
  origin: { kind: "independent" },
  reason: "Fictional reviewed grant",
  evidence: "Fictional private evidence",
};
const original = () => beginAccessDraft(2, 4, target, input, key);
const receipt = {
  customerID: 4,
  target,
  revisions: { view: 1, confirm: 0 },
  changedCount: 1,
  replayed: true,
};
const response = (value: unknown, status = 200) => new Response(JSON.stringify(value), { status });
const page = () =>
  response({
    docs: [],
    page: 1,
    limit: 25,
    totalDocs: 0,
    hasMore: false,
    asOf: new Date().toISOString(),
  });
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}
async function rig(raw: string | null = JSON.stringify(original()), staffID = 2) {
  const { createAccessRecovery } = await import("../src/components/customer/access-recovery.ts");
  const storage = {
    raw,
    broken: "" as "get" | "set" | "remove" | "",
    getItem(_key: string) {
      if (this.broken === "get") throw Error("get failed");
      return this.raw;
    },
    setItem(_key: string, value: string) {
      if (this.broken === "set") throw Error("set failed");
      this.raw = value;
    },
    removeItem(_key: string) {
      if (this.broken === "remove") throw Error("remove failed");
      this.raw = null;
    },
  };
  const calls: { url: string; method: string; body?: BodyInit | null }[] = [];
  let transport = async (_url: string, init?: RequestInit) =>
    init?.method === "POST" ? response(receipt) : page();
  let expired = 0;
  const recovery = createAccessRecovery({
    staffID,
    storage,
    request: async (url: string, init?: RequestInit) => {
      calls.push({ url, method: init?.method ?? "GET", body: init?.body });
      return transport(url, init);
    },
    changed: () => {},
    expired: () => {
      expired++;
    },
  });
  return {
    recovery,
    storage,
    calls,
    expired: () => expired,
    transport: (fn: typeof transport) => {
      transport = fn;
    },
  };
}
test("recovery reads current native scope before revealing preserved body and retries one original key", async () => {
  const r = await rig();
  const gate = deferred<Response>();
  r.transport(async (_u, init) => (init?.method === "POST" ? response(receipt) : gate.promise));
  const loading = r.recovery.load(target);
  assert.equal(r.recovery.snapshot().draft, undefined);
  assert.equal(r.recovery.snapshot().locked, true);
  gate.resolve(page());
  await loading;
  assert.equal(r.recovery.snapshot().draft?.state, "unknown");
  assert.equal(r.recovery.snapshot().draft?.body, original().body);
  assert.equal(
    new URL(r.calls[0].url, "http://example.invalid").searchParams.get("expectedActorID"),
    "2",
  );
  r.transport(async (_u, init) => (init?.method === "POST" ? response(receipt) : page()));
  await r.recovery.refresh();
  assert.ok(r.calls.every((c) => c.method === "GET"));
  await r.recovery.retry();
  assert.equal(r.calls.find((c) => c.method === "POST")?.body, original().body);
  assert.equal(r.storage.raw, null);
  assert.equal(r.recovery.snapshot().locked, false);
});
test("recovery discards late fetch and JSON validation after blur or target change", async () => {
  for (const jsonStage of [false, true]) {
    const r = await rig(),
      gate = deferred<Response>(),
      json = deferred<unknown>();
    const held = page();
    if (jsonStage) held.json = () => json.promise;
    r.transport(async () => (jsonStage ? held : gate.promise));
    const pending = r.recovery.load(target);
    await Promise.resolve();
    r.recovery.hide();
    gate.resolve(page());
    json.resolve({ docs: [] });
    await pending;
    assert.equal(r.recovery.snapshot().draft, undefined);
    assert.equal(r.recovery.snapshot().locked, true);
    r.transport(async () => page());
    await r.recovery.load({ ...target, id: 9 });
    assert.equal(r.recovery.snapshot().draft, undefined);
    assert.equal(r.recovery.snapshot().locked, true);
    assert.equal(JSON.parse(r.storage.raw!).operationKey, key);
    await r.recovery.load(target);
    assert.equal(r.recovery.snapshot().draft?.operationKey, key);
  }
});
test("new employee clears previous cache; malformed and unavailable storage stay closed", async () => {
  const switched = await rig(JSON.stringify(original()), 3);
  await switched.recovery.load(target);
  assert.equal(switched.storage.raw, null);
  assert.equal(switched.recovery.snapshot().draft, undefined);
  assert.equal(switched.calls.length, 0);
  for (const raw of [
    "",
    "bad-json",
    JSON.stringify({ ...original(), staffID: 2147483648 }),
    JSON.stringify({ ...original(), target: { kind: ["inquiry"], id: 8 } }),
  ]) {
    const r = await rig(raw);
    await r.recovery.load(target);
    assert.equal(r.storage.raw, raw);
    assert.equal(r.recovery.snapshot().locked, true);
    assert.equal(r.recovery.snapshot().draft, undefined);
    assert.equal(r.calls.length, 0);
  }
  for (const broken of ["get", "set", "remove"] as const) {
    const r = await rig(JSON.stringify(original()), broken === "remove" ? 3 : 2);
    r.storage.broken = broken;
    await r.recovery.load(target);
    assert.equal(r.recovery.snapshot().locked, true);
    assert.equal(r.recovery.snapshot().draft, undefined);
    assert.equal(r.calls.length, 0);
  }
});
test("uncertain responses preserve frozen request; only valid exact receipt clears it", async () => {
  for (const status of [409, 503, 200]) {
    const r = await rig();
    await r.recovery.load(target);
    r.transport(async () =>
      response(status === 200 ? { ...receipt, changedCount: 0 } : {}, status),
    );
    await r.recovery.retry();
    assert.equal(r.recovery.snapshot().draft?.state, "unknown");
    assert.equal(r.recovery.snapshot().locked, true);
    const cached = JSON.parse(r.storage.raw!);
    assert.equal(cached.body, original().body);
    assert.equal(cached.operationKey, key);
  }
});
test("native 401/403 clears cache and body and freezes old employee page", async () => {
  for (const status of [401, 403]) {
    for (const phase of ["read", "write"]) {
      const r = await rig();
      if (phase === "write") await r.recovery.load(target);
      r.transport(async () => response({}, status));
      if (phase === "read") await r.recovery.load(target);
      else await r.recovery.retry();
      assert.equal(r.storage.raw, null);
      assert.equal(r.recovery.snapshot().draft, undefined);
      assert.equal(r.recovery.snapshot().locked, true);
      assert.equal(r.expired(), 1);
    }
  }
});
test("double retry has one POST and disposal cannot replace another operation record", async () => {
  const r = await rig(),
    gate = deferred<Response>();
  await r.recovery.load(target);
  r.transport(async () => gate.promise);
  const first = r.recovery.retry();
  const second = r.recovery.retry();
  assert.equal(r.calls.filter((c) => c.method === "POST").length, 1);
  const newer = JSON.stringify({
    ...original(),
    operationKey: "22222222-2222-4222-8222-222222222222",
  });
  r.storage.raw = newer;
  r.recovery.dispose();
  gate.resolve(response(receipt));
  await Promise.all([first, second]);
  assert.equal(r.storage.raw, newer);
  assert.equal(r.recovery.snapshot().draft, undefined);
});
test("fresh operation is persisted before POST; failed persistence sends nothing and first409 stays editing", async () => {
  for (const broken of [false, true]) {
    const r = await rig(null);
    await r.recovery.load(target);
    if (broken) r.storage.broken = "set";
    r.transport(async (_u, init) => {
      if (init?.method === "POST") {
        const cached = JSON.parse(r.storage.raw!);
        assert.equal(cached.state, "pending");
        assert.equal(cached.body, init.body);
        return response({}, 409);
      }
      return page();
    });
    await r.recovery.start(4, input);
    assert.equal(r.calls.filter((c) => c.method === "POST").length, broken ? 0 : 1);
    if (!broken) assert.equal(r.recovery.snapshot().draft?.state, "editing");
    else assert.equal(r.recovery.snapshot().locked, true);
  }
});

test("401/403 response headers clear private recovery data without waiting for response JSON", async () => {
  for (const status of [401, 403]) {
    const r = await rig(),
      body = deferred<unknown>();
    await r.recovery.load(target);
    const headersKnown = response({}, status);
    headersKnown.json = () => body.promise;
    r.transport(async () => headersKnown);
    const pending = r.recovery.retry();
    await new Promise<void>((resolve) => setImmediate(resolve));
    const beforeBody = r.recovery.snapshot(),
      cachedBeforeBody = r.storage.raw;
    body.resolve({});
    await pending;
    assert.equal(beforeBody.draft, undefined);
    assert.equal(beforeBody.locked, true);
    assert.equal(cachedBeforeBody, null);
  }
});
test("failed scoped reads never reveal private evidence or erase an unresolved operation", async () => {
  for (const result of [
    response({}, 404),
    response({}, 500),
    response(null),
    response({ unexpected: true }),
  ]) {
    const r = await rig();
    r.transport(async () => result);
    await r.recovery.load(target);
    assert.equal(r.recovery.snapshot().draft, undefined);
    assert.equal(r.recovery.snapshot().locked, true);
    assert.equal(JSON.parse(r.storage.raw!).operationKey, key);
  }
});

test("safe refresh cannot forget an in-memory unknown request when session storage is cleared", async () => {
  const r = await rig();
  await r.recovery.load(target);
  r.storage.raw = null;
  await r.recovery.refresh();
  assert.equal(r.recovery.snapshot().locked, true);
  assert.equal(r.recovery.snapshot().draft?.operationKey, key);
  assert.equal(JSON.parse(r.storage.raw!).body, original().body);
  assert.equal(r.calls.filter((c) => c.method === "GET").length, 2);
});

test("wrong-page navigation retains private in-memory unknown if storage disappears before returning", async () => {
  const r = await rig();
  await r.recovery.load(target);
  await r.recovery.load({ ...target, id: 9 });
  r.storage.raw = null;
  await r.recovery.refresh();
  assert.equal(r.recovery.snapshot().locked, true);
  assert.equal(r.recovery.snapshot().draft, undefined);
  await r.recovery.load(target);
  assert.equal(r.recovery.snapshot().draft?.operationKey, key);
  assert.equal(JSON.parse(r.storage.raw!).body, original().body);
});

test("review1 editing retry persists pending so a reloaded controller remains frozen", async () => {
  const r = await rig(JSON.stringify({ ...original(), state: "editing" })),
    gate = deferred<Response>();
  await r.recovery.load(target);
  r.transport(async () => gate.promise);
  const sending = r.recovery.retry();
  const persistedDuringSend = r.storage.raw;
  gate.resolve(response({}, 503));
  await sending;
  assert.equal(JSON.parse(persistedDuringSend!).state, "pending");
  const reloaded = await rig(persistedDuringSend);
  await reloaded.recovery.load(target);
  assert.equal(reloaded.recovery.snapshot().locked, true);
});
test("review1 every retry persists original key first and refuses another stored operation", async () => {
  for (const change of ["missing", "different", "broken"] as const) {
    const r = await rig();
    await r.recovery.load(target);
    const other = beginAccessDraft(2, 4, target, input, "22222222-2222-4222-8222-222222222222");
    if (change === "missing") r.storage.raw = null;
    if (change === "different") r.storage.raw = JSON.stringify(other);
    if (change === "broken") r.storage.broken = "set";
    let rawAtPost: string | null = null;
    r.transport(async () => {
      rawAtPost = r.storage.raw;
      return response({}, 503);
    });
    await r.recovery.retry();
    assert.equal(r.calls.filter((c) => c.method === "POST").length, change === "missing" ? 1 : 0);
    if (change === "missing") {
      assert.equal(JSON.parse(rawAtPost!).operationKey, key);
      assert.equal(JSON.parse(rawAtPost!).state, "pending");
    }
    if (change === "different") assert.equal(r.storage.raw, JSON.stringify(other));
  }
});
test("review2 native denial always expires old parent even if cache disappeared, changed or throws", async () => {
  for (const change of ["missing", "different", "get-failure"] as const) {
    const r = await rig(),
      gate = deferred<Response>();
    await r.recovery.load(target);
    r.transport(async () => gate.promise);
    const sending = r.recovery.retry();
    const other = JSON.stringify(
      beginAccessDraft(2, 4, target, input, "22222222-2222-4222-8222-222222222222"),
    );
    if (change === "missing") r.storage.raw = null;
    if (change === "different") r.storage.raw = other;
    if (change === "get-failure") r.storage.broken = "get";
    gate.resolve(response({}, 403));
    await sending;
    assert.equal(r.expired(), 1);
    assert.equal(r.recovery.snapshot().draft, undefined);
    assert.equal(r.recovery.snapshot().locked, true);
    if (change === "different") assert.equal(r.storage.raw, other);
  }
});
test("review3 restored editing cannot unlock or start another command before current scoped GET succeeds", async () => {
  const r = await rig(JSON.stringify({ ...original(), state: "editing" })),
    gate = deferred<Response>();
  r.transport(async (_url, init) => (init?.method === "POST" ? response(receipt) : gate.promise));
  const loading = r.recovery.load(target);
  const before = r.recovery.snapshot().locked;
  await r.recovery.start(4, input);
  gate.resolve(response({}, 404));
  await loading;
  assert.equal(before, true);
  assert.equal(r.calls.filter((c) => c.method === "POST").length, 0);
  assert.equal(r.recovery.snapshot().locked, true);
  assert.equal(r.recovery.snapshot().draft, undefined);
});
test("review4 target404 hides cached evidence at headers and requires scoped read before retry", async () => {
  const r = await rig(),
    body = deferred<unknown>();
  await r.recovery.load(target);
  const denied = response({}, 404);
  denied.json = () => body.promise;
  r.transport(async () => denied);
  const sending = r.recovery.retry();
  await new Promise<void>((resolve) => setImmediate(resolve));
  const beforeBody = r.recovery.snapshot().draft;
  body.resolve({});
  await sending;
  assert.equal(beforeBody, undefined);
  assert.equal(r.recovery.snapshot().draft, undefined);
  assert.equal(r.recovery.snapshot().locked, true);
  await r.recovery.retry();
  assert.equal(r.calls.filter((c) => c.method === "POST").length, 1);
  assert.equal(JSON.parse(r.storage.raw!).operationKey, key);
});
test("review5 first opening wrong page retains validated private pending through missing storage", async () => {
  const r = await rig();
  await r.recovery.load({ ...target, id: 9 });
  assert.equal(r.recovery.snapshot().draft, undefined);
  r.storage.raw = null;
  await r.recovery.refresh();
  assert.equal(r.recovery.snapshot().locked, true);
  assert.equal(r.recovery.snapshot().draft, undefined);
  await r.recovery.load(target);
  assert.equal(r.recovery.snapshot().draft?.operationKey, key);
  assert.equal(JSON.parse(r.storage.raw!).body, original().body);
});

test("ordinary sibling denial invalidates recovery and aborts a late scoped read", async () => {
  const r = await rig();
  await r.recovery.load(target);
  const held = deferred<Response>();
  r.transport(async () => held.promise);
  const reading = r.recovery.refresh();
  r.recovery.deny();
  assert.equal(r.expired(), 1);
  assert.equal(r.storage.raw, null);
  held.resolve(page());
  await reading;
  assert.equal(r.recovery.snapshot().locked, true);
  assert.equal(r.recovery.snapshot().draft, undefined);
});
test("ordinary sibling denial preserves a newer operation record", async () => {
  const r = await rig();
  await r.recovery.load(target);
  const newer = original();
  newer.operationKey = "22222222-2222-4222-8222-222222222222";
  newer.body = JSON.stringify({ ...JSON.parse(newer.body), operationKey: newer.operationKey });
  r.storage.raw = JSON.stringify(newer);
  r.recovery.deny();
  assert.equal(r.expired(), 1);
  assert.equal(JSON.parse(r.storage.raw!).operationKey, newer.operationKey);
  assert.equal(r.recovery.snapshot().draft, undefined);
});
test("disposed recovery ignores a late sibling denial", async () => {
  const r = await rig();
  await r.recovery.load(target);
  const raw = r.storage.raw;
  r.recovery.dispose();
  r.recovery.deny();
  assert.equal(r.expired(), 0);
  assert.equal(r.storage.raw, raw);
});

test("review1 scope completion refuses a replacement pending operation", async () => {
  const d = { ...original(), state: "editing" as const };
  const r = await rig(JSON.stringify(d));
  const held = deferred<Response>();
  r.transport(async () => held.promise);
  const reading = r.recovery.load(target);
  const newer = original();
  newer.operationKey = "33333333-3333-4333-8333-333333333333";
  newer.body = JSON.stringify({ ...JSON.parse(newer.body), operationKey: newer.operationKey });
  const replacement = JSON.stringify(newer);
  r.storage.raw = replacement;
  held.resolve(page());
  await reading;
  assert.equal(r.recovery.snapshot().locked, true);
  assert.equal(r.recovery.snapshot().draft, undefined);
  assert.equal(r.storage.raw, replacement);
});
test("review2 POST404 invalidates scope reads started before its headers", async () => {
  const r = await rig();
  await r.recovery.load(target);
  const post = deferred<Response>(),
    scope = deferred<Response>();
  r.transport(async (_url, init) => (init?.method === "POST" ? post.promise : scope.promise));
  const sending = r.recovery.retry();
  await r.recovery.load({ kind: "service-case", id: 9 });
  const reading = r.recovery.load(target);
  post.resolve(response({}, 404));
  await sending;
  assert.equal(r.recovery.snapshot().draft, undefined);
  scope.resolve(page());
  await reading;
  assert.equal(r.recovery.snapshot().draft, undefined);
  assert.equal(r.recovery.snapshot().locked, true);
  r.transport(async () => page());
  await r.recovery.refresh();
  assert.equal(r.recovery.snapshot().draft?.operationKey, key);
});
test("review3 foreground refresh queues behind retry409 and stays locked until new scope", async () => {
  const r = await rig(JSON.stringify({ ...original(), state: "editing" }));
  await r.recovery.load(target);
  const post = deferred<Response>(),
    scope = deferred<Response>();
  r.transport(async (_url, init) => (init?.method === "POST" ? post.promise : scope.promise));
  const sending = r.recovery.retry();
  r.recovery.hide();
  await r.recovery.refresh();
  await r.recovery.refresh();
  post.resolve(response({}, 409));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(r.calls.filter((c) => c.method === "GET").length, 2);
  assert.equal(r.recovery.snapshot().locked, true);
  assert.equal(r.recovery.snapshot().draft, undefined);
  scope.resolve(page());
  await sending;
  assert.equal(r.recovery.snapshot().locked, false);
  assert.equal(r.recovery.snapshot().draft?.operationKey, key);
});

test("new grant start confirms only strict success after durable receipt cleanup", async () => {
  const r = await rig(null);
  await r.recovery.load(target);
  assert.equal(await r.recovery.start(4, input), true);
  assert.equal(r.storage.raw, null);
  const f = await rig(null);
  await f.recovery.load(target);
  f.storage.broken = "set";
  assert.equal(await f.recovery.start(4, input), false);
  assert.equal(f.calls.filter((c) => c.method === "POST").length, 0);
});

test("new start cannot overwrite an operation that appeared after initial load", async () => {
  const r = await rig(null);
  await r.recovery.load(target);
  const later = JSON.stringify(original());
  r.storage.raw = later;
  assert.equal(await r.recovery.start(4, input), false);
  assert.equal(r.storage.raw, later);
  assert.equal(r.calls.filter((c) => c.method === "POST").length, 0);
});

test("review2 confirmed A request unfreezes visible B and invalidates older A reads", async () => {
  for (const returnA of [false, true]) {
    const r = await rig(null);
    await r.recovery.load(target);
    const post = deferred<Response>(),
      scope = deferred<Response>();
    r.transport(async (_u, init) => (init?.method === "POST" ? post.promise : scope.promise));
    const sending = r.recovery.start(4, input);
    await r.recovery.load({ ...target, id: 9 });
    const reading = returnA ? r.recovery.load(target) : undefined;
    post.resolve(response(receipt));
    await sending;
    assert.equal(r.recovery.snapshot().locked, false);
    assert.equal(r.storage.raw, null);
    if (reading) {
      scope.resolve(page());
      await reading;
      assert.equal(r.recovery.snapshot().locked, false);
    }
  }
});
test("review1 prepare reload preserves sole private original and refuses storage failure/replacement", async () => {
  const r = await rig();
  await r.recovery.load(target);
  r.recovery.hide();
  r.storage.raw = null;
  r.storage.broken = "set";
  assert.equal(r.recovery.prepareReload(), false);
  r.storage.broken = "";
  assert.equal(r.recovery.prepareReload(), true);
  assert.equal(JSON.parse(r.storage.raw!).body, original().body);
  const newer = JSON.stringify({
    ...original(),
    operationKey: "22222222-2222-4222-8222-222222222222",
  });
  r.storage.raw = newer;
  assert.equal(r.recovery.prepareReload(), false);
  assert.equal(r.storage.raw, newer);
});

test("review1 contradictory revoke receipt keeps the bound original through reload then exact replay", async () => {
  const revoke = {
    action: "revoke-source",
    expectedActorID: 2,
    customerID: 4,
    target,
    capability: "view",
    expected: { view: 7, confirm: 3 },
    sourceID: 11,
    reason: "Fictional reviewed cascade revocation",
  };
  const expectedReceipt = { changedCount: 5, revisions: { view: 8, confirm: 4 } };
  for (const bad of [
    { customerID: 4, target, revisions: { view: 8, confirm: 3 }, changedCount: 1, replayed: false },
    { customerID: 4, target, revisions: { view: 8, confirm: 4 }, changedCount: 2, replayed: false },
  ]) {
    const r = await rig(null);
    await r.recovery.load(target);
    r.transport(async (_u, init) => (init?.method === "POST" ? response(bad) : page()));
    assert.equal(await r.recovery.start(4, revoke, expectedReceipt), false);
    const saved = JSON.parse(r.storage.raw!);
    assert.equal(saved.state, "unknown");
    assert.deepEqual(saved.expectedReceipt, expectedReceipt);
    assert.equal(r.recovery.snapshot().confirmation, 0);
    const next = await rig(r.storage.raw);
    await next.recovery.load(target);
    next.transport(async (_u, init) =>
      init?.method === "POST"
        ? response({
            customerID: 4,
            target,
            revisions: { view: 8, confirm: 4 },
            changedCount: 5,
            replayed: true,
          })
        : page(),
    );
    assert.equal(await next.recovery.retry(), true);
    assert.equal(next.storage.raw, null);
    assert.equal(next.calls.find((c) => c.method === "POST")?.body, saved.body);
  }
});
test("review1 modified receipt expectation is a different cached record and cannot be cleared", async () => {
  const revoke = {
    action: "revoke-source",
    expectedActorID: 2,
    customerID: 4,
    target,
    capability: "view",
    expected: { view: 7, confirm: 3 },
    sourceID: 11,
    reason: "Fictional reviewed cascade revocation",
  };
  const expectedReceipt = { changedCount: 5, revisions: { view: 8, confirm: 4 } };
  const r = await rig(null);
  await r.recovery.load(target);
  const held = deferred<Response>();
  r.transport(async (_u, init) => (init?.method === "POST" ? held.promise : page()));
  const writing = r.recovery.start(4, revoke, expectedReceipt);
  const changed = JSON.stringify({
    ...JSON.parse(r.storage.raw!),
    expectedReceipt: { ...expectedReceipt, changedCount: 2 },
  });
  r.storage.raw = changed;
  held.resolve(response({ customerID: 4, target, ...expectedReceipt, replayed: true }));
  await writing;
  assert.equal(r.storage.raw, changed);
  assert.equal(r.recovery.snapshot().confirmation, 0);
});

test("D3a2f review1 unchanged main submit after409 reuses the exact saved CRM key and body", async () => {
  const crm = { ...input, origin: { kind: "crm-link", linkID: 11, linkRevision: 4 } };
  const r = await rig(null);
  await r.recovery.load(target);
  r.transport(async (_u, init) => (init?.method === "POST" ? response({}, 409) : page()));
  assert.equal(await r.recovery.start(4, crm), false);
  const first = JSON.parse(r.storage.raw!);
  assert.equal(await r.recovery.start(4, crm), false);
  assert.equal(JSON.parse(r.storage.raw!).operationKey, first.operationKey);
  assert.deepEqual(
    r.calls.filter((c) => c.method === "POST").map((c) => c.body),
    [first.body, first.body],
  );
});

test("D3a2f changed editing intent may create a new key without replaying the previous body", async () => {
  const crm = { ...input, origin: { kind: "crm-link", linkID: 11, linkRevision: 4 } };
  const r = await rig(null);
  await r.recovery.load(target);
  r.transport(async (_u, init) => (init?.method === "POST" ? response({}, 409) : page()));
  await r.recovery.start(4, crm);
  const first = JSON.parse(r.storage.raw!);
  await r.recovery.start(4, { ...crm, reason: "Fictional explicitly changed intent" });
  const changed = JSON.parse(r.storage.raw!);
  assert.notEqual(changed.operationKey, first.operationKey);
  assert.equal(JSON.parse(changed.body).reason, "Fictional explicitly changed intent");
  assert.equal(r.calls.filter((c) => c.method === "POST").length, 2);
});

test("wrong target exposes only owner-bound original navigation metadata until native scope recheck", async () => {
  const r = await rig();
  await r.recovery.load({ kind: "inquiry", id: 7 });
  assert.deepEqual(r.recovery.snapshot().originalTarget, { kind: "service-case", id: 8 });
  assert.equal(r.recovery.snapshot().draft, undefined);
  assert.doesNotMatch(JSON.stringify(r.recovery.snapshot()), /private evidence/);
  assert.equal(r.calls.length, 0);
  const metadata = r.recovery.snapshot().originalTarget!;
  metadata.id = 99;
  assert.deepEqual(r.recovery.snapshot().originalTarget, { kind: "service-case", id: 8 });
  await r.recovery.load(target);
  assert.equal(r.recovery.snapshot().draft?.body, original().body);
  r.recovery.hide();
  assert.equal(r.recovery.snapshot().originalTarget, undefined);
  const other = await rig(JSON.stringify(original()), 3);
  await other.recovery.load(target);
  assert.equal(other.recovery.snapshot().originalTarget, undefined);
  assert.equal(other.recovery.snapshot().draft, undefined);
});
