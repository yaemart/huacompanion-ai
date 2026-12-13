import assert from "node:assert/strict";
import test from "node:test";
import {
  createStaffQuoteV3Recovery,
  staffQuoteSlot,
} from "../src/components/business/quote-v3/recovery.ts";

const key = "f0000000-0000-4000-8000-000000000001";
const body = JSON.stringify(
  {
    action: "send",
    expectedActorID: 7,
    caseID: 11,
    protocol: "quote-v3",
    expectedCaseRevision: 5,
    operationKey: key,
    quote: 13,
    expectedQuoteUpdatedAt: "2026-01-01T00:00:00.000Z",
  },
  null,
  2,
);
const proof = {
  actorID: 7,
  teamID: 3,
  caseID: 11,
  action: "send",
  operationKey: key,
  digest: "a".repeat(64),
  seal: "b".repeat(64),
};
const result = { case: 11, quote: 13, quoteRevision: 2, eventID: 19 };
function fixture() {
  const slots = new Map<string, string>();
  const attempts: string[] = [];
  let verified = true;
  let response = () => Promise.resolve(Response.json(result, { headers: { "X-Quote-Key": key } }));
  const storage = {
    getItem: (k: string) => slots.get(k) ?? null,
    setItem: (k: string, v: string) => {
      slots.set(k, v);
    },
    removeItem: (k: string) => {
      slots.delete(k);
    },
  };
  const engine = (teamID = 3) =>
    createStaffQuoteV3Recovery({
      actorID: 7,
      caseID: 11,
      teamID,
      storage,
      verify: async (raw, team) => {
        if (!verified || raw !== body || (team !== undefined && team !== 3)) throw Error("denied");
        return proof;
      },
      request: async (_url, init) => {
        assert.equal(JSON.parse(slots.get(staffQuoteSlot)!).body, init!.body);
        assert.equal(new Headers(init!.headers).get("X-Quote-Team"), "3");
        attempts.push(String(init!.body));
        return response();
      },
    });
  return {
    slots,
    attempts,
    storage,
    engine,
    allow: (v: boolean) => {
      verified = v;
    },
    reply: (r: typeof response) => {
      response = r;
    },
  };
}
test("the original desk team is required before the first inspection or write", async () => {
  const f = fixture();
  assert.equal(await f.engine(4).submit(body), false);
  assert.deepEqual(f.attempts, []);
  assert.equal(f.slots.size, 0);
});
test("a lost response preserves the exact bytes and key across a new owner and retry", async () => {
  const f = fixture(),
    a = f.engine();
  f.reply(async () => {
    throw Error("response lost");
  });
  assert.equal(await a.submit(body), false);
  assert.equal(JSON.parse(f.slots.get(staffQuoteSlot)!).state, "unknown");
  a.dispose();
  const b = f.engine();
  assert.equal(b.snapshot().body, undefined);
  assert.equal(await b.check(), true);
  assert.equal(b.snapshot().body, body);
  assert.equal(await b.submit(body), false);
  f.reply(async () =>
    Response.json({ ...result, duplicate: true }, { headers: { "X-Quote-Key": key } }),
  );
  assert.equal(await b.retry(), true);
  assert.deepEqual(f.attempts, [body, body]);
  assert.equal(f.slots.has(staffQuoteSlot), false);
});
for (const code of [400, 409])
  test("only a known first zero-write response releases the slot " + code, async () => {
    const f = fixture(),
      a = f.engine();
    const reject = async () =>
      Response.json(
        { error: "denied" },
        { status: code, headers: { "X-Quote-Outcome": "not-applied" } },
      );
    f.reply(reject);
    assert.equal(await a.submit(body), false);
    assert.equal(f.slots.size, 0);
    f.reply(async () => new Response(null, { status: 503 }));
    await a.submit(body);
    f.reply(reject);
    await a.retry();
    assert.equal(JSON.parse(f.slots.get(staffQuoteSlot)!).body, body);
  });
test("malformed storage, failed persistence and revoked verification prevent sending", async () => {
  const f = fixture();
  f.slots.set(staffQuoteSlot, "broken");
  assert.equal(await f.engine().submit(body), false);
  assert.equal(f.slots.get(staffQuoteSlot), "broken");
  f.slots.clear();
  f.storage.setItem = () => {
    throw Error("quota");
  };
  assert.equal(await f.engine().submit(body), false);
  assert.deepEqual(f.attempts, []);
  const g = fixture(),
    a = g.engine();
  g.reply(async () => new Response(null, { status: 503 }));
  await a.submit(body);
  const stored = g.slots.get(staffQuoteSlot);
  await a.check();
  g.allow(false);
  assert.equal(await a.retry(), false);
  assert.equal(a.snapshot().body, undefined);
  assert.equal(g.slots.get(staffQuoteSlot), stored);
  assert.equal(g.attempts.length, 1);
});
test("disappearing unresolved bytes or failed cleanup never open a second write in the same owner", async () => {
  const f = fixture(),
    a = f.engine();
  f.reply(async () => new Response(null, { status: 503 }));
  await a.submit(body);
  f.slots.clear();
  assert.equal(await a.submit(body), false);
  assert.equal(f.attempts.length, 1);
  const g = fixture(),
    b = g.engine();
  g.storage.removeItem = (k) => {
    g.slots.delete(k);
    throw Error("cleanup interrupted");
  };
  assert.equal(await b.submit(body), false);
  assert.equal(await b.submit(body), false);
  assert.equal(g.attempts.length, 1);
});
test("a replaced slot and late response cannot disclose or remove another attempt", async () => {
  const f = fixture(),
    a = f.engine();
  let release!: (r: Response) => void;
  f.reply(
    () =>
      new Promise((r) => {
        release = r;
      }),
  );
  const running = a.submit(body);
  while (!release) await new Promise((r) => setImmediate(r));
  const original = f.slots.get(staffQuoteSlot)!;
  const replacement = JSON.stringify({ ...JSON.parse(original), attempt: 8 });
  f.slots.set(staffQuoteSlot, replacement);
  a.hide();
  release(Response.json(result, { headers: { "X-Quote-Key": key } }));
  assert.equal(await running, false);
  assert.equal(f.slots.get(staffQuoteSlot), replacement);
  assert.equal(a.snapshot().body, undefined);
});
test("malformed or mismatched success and an unmarked conflict retain the original", async () => {
  for (const bad of [
    () => Response.json({ ...result, quote: 98 }, { headers: { "X-Quote-Key": key } }),
    () => Response.json(result),
    () => Response.json({ error: "conflict" }, { status: 409 }),
  ]) {
    const f = fixture(),
      a = f.engine();
    f.reply(async () => bad());
    assert.equal(await a.submit(body), false);
    assert.equal(JSON.parse(f.slots.get(staffQuoteSlot)!).state, "unknown");
    for (const k of ["digest", "seal"]) {
      const fresh = f.engine(),
        saved = JSON.parse(f.slots.get(staffQuoteSlot)!);
      f.slots.set(staffQuoteSlot, JSON.stringify({ ...saved, [k]: "0".repeat(64) }));
      assert.equal(await fresh.check(), false);
      assert.equal(fresh.snapshot().body, undefined);
      f.slots.set(staffQuoteSlot, JSON.stringify(saved));
    }
  }
});
test("unverified and replaced slots withdraw the previously displayed original", async () => {
  const f = fixture(),
    a = f.engine();
  f.reply(async () => new Response(null, { status: 503 }));
  await a.submit(body);
  await a.check();
  assert.equal(a.snapshot().body, body);
  f.slots.set(staffQuoteSlot, "damaged");
  assert.equal(a.snapshot().body, undefined);
  assert.equal(await a.retry(), false);
  assert.equal(f.slots.get(staffQuoteSlot), "damaged");
});
test("a duplicate envelope field cannot be ignored on recovery", async () => {
  const f = fixture(),
    a = f.engine();
  f.reply(async () => new Response(null, { status: 503 }));
  await a.submit(body);
  const damaged = '{"body":"private shadow",' + f.slots.get(staffQuoteSlot)!.slice(1);
  f.slots.set(staffQuoteSlot, damaged);
  const b = f.engine();
  assert.equal(await b.check(), false);
  assert.equal(await b.retry(), false);
  assert.equal(f.slots.get(staffQuoteSlot), damaged);
});
test("hiding an owner prevents a stale retry until its next explicit scope check", async () => {
  const f = fixture(),
    a = f.engine();
  f.reply(async () => new Response(null, { status: 503 }));
  await a.submit(body);
  a.hide();
  assert.equal(await a.retry(), false);
  assert.equal(f.attempts.length, 1);
  assert.equal(await a.check(), true);
  f.reply(async () => Response.json(result, { headers: { "X-Quote-Key": key } }));
  assert.equal(await a.retry(), true);
});
