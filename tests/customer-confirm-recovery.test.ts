import assert from "node:assert/strict";
import test from "node:test";
const t = {
  customerID: 4,
  caseID: 8,
  quoteID: 12,
  expectedQuoteUpdatedAt: "2026-12-02T00:00:00.000Z",
};
const key = "11111111-1111-4111-8111-111111111111";
const native = (id = 4) => Response.json({ authenticated: true, customerID: id, track: "v1" });
async function harness(
  post: () => Promise<Response> = async () => new Response("{}", { status: 503 }),
) {
  const m = await import("../src/components/customer/quote-confirm-recovery.ts");
  const p = await import("../src/components/customer/quote-confirm-draft.ts");
  const slots = new Map<string, string>(),
    calls: { url: string; body?: string | null; saved?: string }[] = [];
  let expired = 0,
    unavailable = 0;
  const storage = {
    getItem: (k: string) => slots.get(k) ?? null,
    setItem: (k: string, v: string) => {
      slots.set(k, v);
    },
    removeItem: (k: string) => {
      slots.delete(k);
    },
  };
  const request = async (url: string, init?: RequestInit) => {
    calls.push({
      url,
      body: init?.body as string | undefined,
      saved: slots.get(p.quoteConfirmStorageKey),
    });
    return init?.method === "POST"
      ? post()
      : url.startsWith("/api/business/customer?")
        ? Response.json({ docs: [{ id: 12 }], page: 1, totalDocs: 1, hasMore: false })
        : native();
  };
  const make = (id = 4, send = request) =>
    m.quoteConfirmationRecovery({
      customerID: id,
      storage,
      request: send,
      expired: () => {
        expired++;
      },
      unavailable: () => {
        unavailable++;
      },
    });
  return { ...p, make, storage, slots, calls, request, notices: () => ({ expired, unavailable }) };
}
test("503 and reload replay exactly the persisted original body despite new page version", async () => {
  const h = await harness(),
    a = h.make();
  await a.start(t, true);
  const raw = h.slots.get(h.quoteConfirmStorageKey)!,
    d = JSON.parse(raw),
    body = d.body;
  assert.equal(d.state, "unknown");
  assert.equal(JSON.parse(h.calls.find((c) => c.body)!.saved!).state, "pending");
  a.dispose();
  const b = h.make();
  assert.equal(b.snapshot().draft, undefined);
  await b.check();
  assert.equal(b.snapshot().draft?.body, body);
  await b.start({ ...t, expectedQuoteUpdatedAt: "2026-12-03T00:00:00.000Z" }, true);
  await b.retry();
  assert.deepEqual(
    h.calls.filter((c) => c.body).map((c) => c.body),
    [body, body],
  );
});
for (const status of [401, 403, 404, 409])
  test(`status ${status} settles before stalled JSON and preserves correct original intent`, async () => {
    const h = await harness(
        async () => ({ status, json: () => new Promise(() => {}) }) as Response,
      ),
      a = h.make();
    await a.start(t, true);
    if (status === 401 || status === 403) {
      assert.equal(h.slots.size, 0);
      assert.equal(h.notices().expired, 1);
    } else {
      assert.equal(
        JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!).state,
        status === 409 ? "conflict" : "unknown",
      );
      assert.equal(h.notices().unavailable, status === 404 ? 1 : 0);
    }
  });
test("unknown cannot downgrade on later409 and body/key cannot be replaced", async () => {
  let status = 503;
  const h = await harness(async () => new Response("{}", { status })),
    a = h.make();
  await a.start(t, true);
  const before = JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!);
  status = 409;
  await a.retry();
  await a.start({ ...t, quoteID: 13 }, true);
  const after = JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!);
  assert.equal(after.state, "unknown");
  assert.equal(after.body, before.body);
  assert.equal(after.key, before.key);
});
test("wrong or lost successful response keeps original key; matching replay clears only its slot", async () => {
  let result: "loss" | "wrong" | "good" = "loss";
  const h = await harness(async () => {
      if (result === "loss") throw Error("MOCK lost response");
      return Response.json({ case: result === "wrong" ? 9 : 8, quote: 12, duplicate: true });
    }),
    a = h.make();
  await a.start(t, true);
  const body = JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!).body;
  result = "wrong";
  await a.retry();
  assert.equal(JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!).body, body);
  result = "good";
  assert.equal(await a.retry(), true);
  assert.equal(h.slots.size, 0);
});
test("storage failure or foreign/corrupted slot never sends an intent or exposes its body", async () => {
  for (const mode of ["read", "write", "corrupt", "foreign"]) {
    const h = await harness();
    if (mode === "read")
      h.storage.getItem = () => {
        throw Error("MOCK unavailable");
      };
    if (mode === "write")
      h.storage.setItem = () => {
        throw Error("MOCK quota");
      };
    if (mode === "corrupt") h.slots.set(h.quoteConfirmStorageKey, "bad");
    if (mode === "foreign")
      h.slots.set(
        h.quoteConfirmStorageKey,
        JSON.stringify(h.quoteConfirmDraft({ ...t, customerID: 7 }, key)),
      );
    const a = h.make();
    await a.start(t, true);
    await a.retry();
    assert.equal(h.calls.filter((c) => c.body).length, 0, mode);
    assert.equal(a.snapshot().draft, undefined, mode);
  }
});
test("mismatched or legacy native identity cannot reach the POST transport", async () => {
  for (const value of [
    { authenticated: true, track: "v1", customerID: 7 },
    { authenticated: true, track: "legacy", customerID: 4 },
    { authenticated: false },
  ]) {
    const h = await harness();
    const a = h.make(4, async (url, init) => {
      h.calls.push({ url, body: init?.body as string });
      return Response.json(value);
    });
    await a.start(t, true);
    assert.equal(h.calls.filter((c) => c.body).length, 0);
    assert.equal(a.snapshot().draft, undefined);
  }
});
test("no consent and repeated click cannot generate another intent while original POST is held", async () => {
  let release!: (r: Response) => void, entered!: () => void;
  const started = new Promise<void>((r) => (entered = r)),
    h = await harness(() => {
      entered();
      return new Promise((r) => (release = r));
    }),
    a = h.make();
  await a.start(t, false);
  assert.equal(h.calls.length, 0);
  const first = a.start(t, true);
  await started;
  await a.start({ ...t, quoteID: 13 }, true);
  await a.retry();
  assert.equal(h.calls.filter((c) => c.body).length, 1);
  release(new Response("{}", { status: 503 }));
  await first;
});
test("late old identity refusal cannot erase another account draft or call current expiry", async () => {
  let release!: (r: Response) => void, entered!: () => void;
  const started = new Promise<void>((r) => (entered = r)),
    h = await harness(() => {
      entered();
      return new Promise((r) => (release = r));
    }),
    a = h.make();
  const old = a.start(t, true);
  await started;
  a.dispose(true);
  const other = h.quoteConfirmDraft({ ...t, customerID: 7, quoteID: 18 }, key),
    raw = JSON.stringify(other);
  h.slots.set(h.quoteConfirmStorageKey, raw);
  release(new Response("{}", { status: 401 }));
  await old;
  assert.equal(h.slots.get(h.quoteConfirmStorageKey), raw);
  assert.equal(h.notices().expired, 0);
});
test("hide/show prevents late receipt publication, while original unknown remains replayable", async () => {
  let release!: (r: Response) => void, entered!: () => void;
  const started = new Promise<void>((r) => (entered = r)),
    h = await harness(() => {
      entered();
      return new Promise((r) => (release = r));
    }),
    a = h.make();
  const old = a.start(t, true);
  await started;
  const body = JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!).body;
  a.hide();
  a.show();
  release(Response.json({ case: 8, quote: 12 }));
  await old;
  assert.equal(a.snapshot().draft, undefined);
  assert.equal(JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!).body, body);
  assert.equal(JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!).state, "unknown");
});
test("disposed engine publishes no later observer update", { timeout: 5000 }, async () => {
  const m = await import("../src/components/customer/quote-confirm-recovery.ts"),
    h = await harness();
  let release!: (r: Response) => void,
    entered!: () => void,
    count = 0;
  const started = new Promise<void>((r) => (entered = r));
  const a = m.quoteConfirmationRecovery({
    customerID: 4,
    storage: h.storage,
    request: async (_u, i) =>
      i?.method === "POST"
        ? (entered(), new Promise<Response>((r) => (release = r)))
        : _u.startsWith("/api/business/customer?")
          ? Response.json({ docs: [{ id: 12 }], page: 1, totalDocs: 1, hasMore: false })
          : native(),
    changed: () => {
      count++;
    },
  });
  const old = a.start(t, true);
  await started;
  a.dispose();
  const checkpoint = count;
  release(Response.json({ case: 8, quote: 12 }));
  await old;
  assert.equal(count, checkpoint);
});
test("a replaced slot fences an old refusal even without disposal", async () => {
  let release!: (r: Response) => void, entered!: () => void;
  const started = new Promise<void>((r) => (entered = r)),
    h = await harness(() => {
      entered();
      return new Promise((r) => (release = r));
    }),
    a = h.make();
  const pending = a.start(t, true);
  await started;
  const other = JSON.stringify(h.quoteConfirmDraft({ ...t, customerID: 7 }, key));
  h.slots.set(h.quoteConfirmStorageKey, other);
  release(new Response("{}", { status: 403 }));
  await pending;
  assert.equal(h.slots.get(h.quoteConfirmStorageKey), other);
  assert.equal(h.notices().expired, 0);
  assert.equal(a.snapshot().draft, undefined);
});
test("two instances cannot downgrade a later unknown with an earlier pending409", async () => {
  const releases: ((r: Response) => void)[] = [];
  let enter1!: () => void, enter2!: () => void;
  const firstReady = new Promise<void>((r) => (enter1 = r)),
    secondReady = new Promise<void>((r) => (enter2 = r));
  const h = await harness(
    () =>
      new Promise<Response>((r) => {
        releases.push(r);
        if (releases.length === 1) enter1();
        else enter2();
      }),
  );
  const a = h.make(),
    one = a.start(t, true);
  await firstReady;
  const b = h.make(),
    two = b.retry();
  await secondReady;
  releases[1](new Response("{}", { status: 409 }));
  await two;
  const original = JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!);
  assert.equal(original.state, "unknown");
  releases[0](new Response("{}", { status: 409 }));
  await one;
  assert.equal(h.slots.get(h.quoteConfirmStorageKey), JSON.stringify(original));
});

test("native identity alone cannot expose a revoked target or reach confirmation POST", async () => {
  const h = await harness();
  const a = h.make(4, async (url, init) => {
    h.calls.push({ url, body: init?.body as string });
    return url.startsWith("/api/business/customer?")
      ? new Response("{}", { status: 404 })
      : init?.method === "POST"
        ? new Response("{}", { status: 503 })
        : native();
  });
  await a.start(t, true);
  await a.check();
  assert.equal(h.calls.filter((c) => c.body).length, 0);
  assert.equal(a.snapshot().draft, undefined);
  assert.ok(h.slots.get(h.quoteConfirmStorageKey));
});

test("scope completion cannot reverify a hidden generation between awaited continuations", async () => {
  const h = await harness();
  h.slots.set(h.quoteConfirmStorageKey, JSON.stringify(h.quoteConfirmDraft(t, key)));
  const a = h.make(4, async (url) => {
    if (!url.startsWith("/api/business/customer?")) return native();
    return {
      status: 200,
      json: async () => {
        queueMicrotask(() => queueMicrotask(() => a.hide()));
        return { docs: [{ id: 12 }], page: 1, totalDocs: 1, hasMore: false };
      },
    } as Response;
  });
  await a.check();
  a.show();
  assert.equal(a.snapshot().draft, undefined);
});
test("target verification paginates without replacing original version and rejects malformed pages", async () => {
  const h = await harness();
  h.slots.set(h.quoteConfirmStorageKey, JSON.stringify(h.quoteConfirmDraft(t, key)));
  const pages: number[] = [];
  const a = h.make(4, async (url) => {
    if (!url.startsWith("/api/business/customer?")) return native();
    const page = Number(new URL(url, "https://test.invalid").searchParams.get("page"));
    pages.push(page);
    return Response.json({
      docs:
        page === 1
          ? Array.from({ length: 100 }, (_, i) => ({ id: 100 + i }))
          : [{ id: 12, updatedAt: "newer" }],
      page,
      totalDocs: 101,
      hasMore: page === 1,
    });
  });
  await a.check();
  assert.deepEqual(pages, [1, 2]);
  assert.equal(a.snapshot().draft?.expectedQuoteUpdatedAt, t.expectedQuoteUpdatedAt);
  a.dispose();
  const b = h.make(4, async (url) =>
    url.startsWith("/api/business/customer?")
      ? Response.json({ docs: [{ id: 12 }], page: 2, totalDocs: 1, hasMore: false })
      : native(),
  );
  await b.check();
  assert.equal(b.snapshot().draft, undefined);
});

for (const status of [401, 409])
  test(`a later same-key retry owns the slot before earlier ${status} settles`, async () => {
    const replies: ((r: Response) => void)[] = [];
    const ready: (() => void)[] = [];
    const first = new Promise<void>((r) => ready.push(r));
    const second = new Promise<void>((r) => ready.push(r));
    const h = await harness(
      () =>
        new Promise<Response>((resolve) => {
          replies.push(resolve);
          ready[replies.length - 1]();
        }),
    );
    const a = h.make(),
      one = a.start(t, true);
    await first;
    const b = h.make(),
      two = b.retry();
    await second;
    const newest = h.slots.get(h.quoteConfirmStorageKey);
    replies[0](new Response("{}", { status }));
    await one;
    assert.equal(h.slots.get(h.quoteConfirmStorageKey), newest);
    assert.equal(h.notices().expired, 0);
    replies[1](Response.json({ case: 8, quote: 12, duplicate: true }));
    assert.equal(await two, true);
    assert.equal(h.slots.size, 0);
  });
for (const value of [null, {}, { authenticated: "false" }, { authenticated: 0 }])
  test(`malformed native200 preserves original intent: ${JSON.stringify(value)}`, async () => {
    const h = await harness();
    const original = JSON.stringify(h.quoteConfirmDraft(t, key));
    h.slots.set(h.quoteConfirmStorageKey, original);
    const a = h.make(4, async () => Response.json(value));
    await a.retry();
    const retained = h.slots.get(h.quoteConfirmStorageKey);
    assert.ok(retained);
    assert.equal(JSON.parse(retained).body, JSON.parse(original).body);
    assert.equal(JSON.parse(retained).key, key);
    assert.equal(h.notices().expired, 0);
    assert.equal(a.snapshot().draft, undefined);
  });
test("empty identity check cannot lend verification to a new unverified target", async () => {
  const h = await harness();
  const m = await import("../src/components/customer/quote-confirm-recovery.ts");
  const observed: unknown[] = [];
  const a = m.quoteConfirmationRecovery({
    customerID: 4,
    storage: h.storage,
    request: async (url) =>
      url.startsWith("/api/business/customer?") ? new Response("{}", { status: 404 }) : native(),
    changed: () => observed.push(a.snapshot().draft),
  });
  await a.check();
  await a.start(t, true);
  assert.ok(observed.every((d) => d === undefined));
});
test("snapshot immediately masks a verified draft after external slot replacement", async () => {
  const h = await harness(),
    a = h.make();
  await a.start(t, true);
  await a.check();
  assert.ok(a.snapshot().draft);
  h.slots.set(
    h.quoteConfirmStorageKey,
    JSON.stringify(h.quoteConfirmDraft({ ...t, customerID: 7 }, key)),
  );
  assert.equal(a.snapshot().draft, undefined);
});
for (const docs of [[{ id: 12 }], []])
  test(`contradictory scope counts are read failure and never target revocation (${docs.length})`, async () => {
    const h = await harness();
    h.slots.set(h.quoteConfirmStorageKey, JSON.stringify(h.quoteConfirmDraft(t, key)));
    const a = h.make(4, async (url) =>
      url.startsWith("/api/business/customer?")
        ? Response.json({ docs, page: 1, totalDocs: docs.length ? 0 : 1, hasMore: false })
        : native(),
    );
    await a.check();
    assert.equal(a.snapshot().draft, undefined);
    assert.equal(h.notices().unavailable, 0);
    assert.ok(h.slots.get(h.quoteConfirmStorageKey));
  });
test("retry acquires ownership before native identity resolves and revision overflow blocks POST", async () => {
  let enter!: () => void, settleOld!: (r: Response) => void;
  const ready = new Promise<void>((r) => (enter = r));
  const h = await harness(() => {
    enter();
    return new Promise<Response>((r) => (settleOld = r));
  });
  const a = h.make(),
    old = a.start(t, true);
  await ready;
  let identity!: (r: Response) => void;
  const b = h.make(4, async (url, init) =>
    init?.method === "POST"
      ? new Response("{}", { status: 503 })
      : url.startsWith("/api/business/customer?")
        ? Response.json({ docs: [{ id: 12 }], page: 1, totalDocs: 1, hasMore: false })
        : new Promise<Response>((r) => (identity = r)),
  );
  const newer = b.retry(),
    raw = h.slots.get(h.quoteConfirmStorageKey);
  settleOld(new Response("{}", { status: 401 }));
  await old;
  assert.equal(h.slots.get(h.quoteConfirmStorageKey), raw);
  assert.equal(h.notices().expired, 0);
  identity(native());
  await newer;
  const d = JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!);
  h.slots.set(
    h.quoteConfirmStorageKey,
    JSON.stringify({ ...d, revision: Number.MAX_SAFE_INTEGER }),
  );
  let requests = 0;
  const c = h.make(4, async () => {
    requests++;
    return native();
  });
  await c.retry();
  assert.equal(requests, 0);
  assert.equal(c.snapshot().blocked, true);
  assert.equal(JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!).body, d.body);
});
test("only verified fresh conflict can be explicitly abandoned for a new review", async () => {
  const h = await harness(async () => new Response("{}", { status: 409 }));
  const a = h.make() as ReturnType<typeof h.make> & { reviewConflict(): boolean };
  await a.start(t, true);
  assert.equal(a.snapshot().state, "conflict");
  assert.equal(a.reviewConflict(), true);
  assert.equal(a.snapshot().draft, undefined);
  assert.equal(h.slots.size, 0);
  assert.equal(a.reviewConflict(), false);
});
test("unknown and replaced slots cannot be abandoned by a conflict review", async () => {
  const h = await harness(),
    a = h.make() as ReturnType<typeof h.make> & { reviewConflict(): boolean };
  await a.start(t, true);
  await a.check();
  const original = h.slots.get(h.quoteConfirmStorageKey);
  assert.equal(a.reviewConflict(), false);
  assert.equal(h.slots.get(h.quoteConfirmStorageKey), original);
  const other = JSON.stringify(h.quoteConfirmDraft({ ...t, customerID: 7 }, key));
  h.slots.set(h.quoteConfirmStorageKey, other);
  assert.equal(a.reviewConflict(), false);
  assert.equal(h.slots.get(h.quoteConfirmStorageKey), other);
});
test("silent storage readback mismatch blocks before any transport call", async () => {
  const { quoteConfirmationRecovery } =
    await import("../src/components/customer/quote-confirm-recovery.ts");
  let requests = 0;
  const a = quoteConfirmationRecovery({
    customerID: 4,
    storage: { getItem: () => null, setItem() {}, removeItem() {} },
    request: async () => {
      requests++;
      return native();
    },
  });
  await a.start(t, true);
  assert.equal(a.snapshot().blocked, true);
  assert.equal(a.snapshot().locked, true);
  assert.equal(a.snapshot().draft, undefined);
  assert.equal(requests, 0);
});
for (const data of [
  { authenticated: false, available: true, email: "A", customerID: 4, track: "v1" },
  { authenticated: false },
  { authenticated: false, available: 1 },
])
  test(`contradictory anonymous recovery200 never clears original key: ${JSON.stringify(data)}`, async () => {
    const h = await harness();
    const original = h.quoteConfirmDraft(t, key);
    h.slots.set(h.quoteConfirmStorageKey, JSON.stringify(original));
    const a = h.make(4, async () => Response.json(data));
    await a.retry();
    assert.ok(h.slots.get(h.quoteConfirmStorageKey));
    assert.equal(JSON.parse(h.slots.get(h.quoteConfirmStorageKey)!).body, original.body);
    assert.equal(h.notices().expired, 0);
    assert.equal(a.snapshot().draft, undefined);
  });
for (const phase of ["identity", "scope", "post"])
  for (const status of [401, 403, 404])
    test(`current ${phase}${status} withdraws despite unreadable storage`, async () => {
      const h = await harness();
      let broken = false,
        settle!: (r: Response) => void,
        entered!: () => void;
      const ready = new Promise<void>((r) => (entered = r));
      const get = h.storage.getItem;
      h.storage.getItem = (k) => {
        if (broken) throw Error("MOCK denied read");
        return get(k);
      };
      const a = h.make(4, async (url, init) => {
        const at =
          init?.method === "POST"
            ? "post"
            : url.startsWith("/api/business/customer?")
              ? "scope"
              : "identity";
        if (at === phase) {
          entered();
          return new Promise<Response>((r) => (settle = r));
        }
        return at === "scope"
          ? Response.json({ docs: [{ id: 12 }], page: 1, totalDocs: 1, hasMore: false })
          : native();
      });
      const pending = a.start(t, true);
      await ready;
      broken = true;
      settle(new Response("{}", { status }));
      await pending;
      assert.equal(h.notices().expired, status === 404 ? 0 : 1);
      assert.equal(h.notices().unavailable, status === 404 ? 1 : 0);
      assert.equal(a.snapshot().draft, undefined);
      assert.ok(h.slots.get(h.quoteConfirmStorageKey));
    });
test("valid anonymous200 withdraws even when storage becomes unreadable in flight", async () => {
  const h = await harness();
  let broken = false;
  const get = h.storage.getItem;
  h.storage.getItem = (k) => {
    if (broken) throw Error("MOCK read denied");
    return get(k);
  };
  const a = h.make(4, async () => {
    broken = true;
    return Response.json({ available: true, authenticated: false });
  });
  await a.start(t, true);
  assert.equal(h.notices().expired, 1);
  assert.equal(a.snapshot().draft, undefined);
  assert.ok(h.slots.get(h.quoteConfirmStorageKey));
});
