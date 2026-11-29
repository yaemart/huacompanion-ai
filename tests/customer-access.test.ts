import assert from "node:assert/strict";
import test from "node:test";
import {
  parseGrantCommand,
  parseAccessPage,
  canonicalAccessBody,
} from "../src/lib/customer-access.ts";

const key = "A0000000-0000-4000-8000-000000000001";
const base = () => ({
  action: "grant",
  operationKey: key,
  expectedActorID: 7,
  customerID: 2,
  target: { kind: "inquiry", id: 9 },
  expected: { view: 0, confirm: 0 },
  capability: "view",
  reason: "  identity verified  ",
  evidence: "identity evidence",
  origin: { kind: "independent" },
});

test("grant parser normalizes UUID and evidence without changing the input", () => {
  const input = base();
  const result = parseGrantCommand(input);
  assert.equal(result.operationKey, key.toLowerCase());
  assert.equal(result.reason, "identity verified");
  assert.equal(input.operationKey, key);
  assert.deepEqual(result.target, { kind: "inquiry", id: 9 });
});
test("only service-case can receive quote confirmation and CRM origin requires exact version", () => {
  assert.throws(() => parseGrantCommand({ ...base(), capability: "confirm-quote" }));
  assert.equal(
    parseGrantCommand({
      ...base(),
      target: { kind: "service-case", id: 3 },
      capability: "confirm-quote",
      origin: { kind: "crm-link", linkID: 4, linkRevision: 2 },
    }).capability,
    "confirm-quote",
  );
  for (const origin of [
    { kind: "crm-link", linkID: 4 },
    { kind: "legacy-import" },
    { kind: "independent", linkID: 1 },
    { kind: "crm-link", linkID: 4, linkRevision: 0 },
  ])
    assert.throws(() => parseGrantCommand({ ...base(), origin }));
});
test("unknown actions and fields cannot become authorization commands", () => {
  for (const patch of [
    { action: "link" },
    { action: ["grant"] },
    { action: { toString: () => "grant" } },
    { action: "__proto__" },
    { email: "a@example.invalid" },
    { expectedActorID: undefined },
    { expected: undefined },
    { sourceID: 1 },
  ])
    assert.throws(() => parseGrantCommand({ ...base(), ...patch }));
  for (const raw of [null, [], "grant", 1, Object.assign(new Date(), base())])
    assert.throws(() => parseGrantCommand(raw));
  assert.throws(() =>
    parseGrantCommand({ ...base(), target: { kind: "inquiry", id: 9, hidden: true } }),
  );
  assert.throws(() =>
    parseGrantCommand({ ...base(), expected: { view: 0, confirm: 0, hidden: 1 } }),
  );
});
test("IDs and revisions reject coercion, unsafe numbers and malformed slot versions", () => {
  for (const bad of [0, -1, 1.5, "1", "1e2", " 1", NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    assert.throws(() => parseGrantCommand({ ...base(), customerID: bad }));
    assert.throws(() => parseGrantCommand({ ...base(), expectedActorID: bad }));
    assert.throws(() => parseGrantCommand({ ...base(), target: { kind: "inquiry", id: bad } }));
  }
  for (const expected of [
    { view: -1, confirm: 0 },
    { view: 0, confirm: 1 },
    { view: 0.5, confirm: 0 },
    { view: "0", confirm: 0 },
  ])
    assert.throws(() => parseGrantCommand({ ...base(), expected }));
});
test("evidence and reasons enforce trimmed length boundaries and valid UUID", () => {
  for (const size of [10, 2000])
    assert.equal(
      parseGrantCommand({ ...base(), reason: "x".repeat(size), evidence: "x".repeat(size) }).reason
        .length,
      size,
    );
  for (const value of ["x".repeat(9), "x".repeat(2001), " ".repeat(10), 123, null]) {
    assert.throws(() => parseGrantCommand({ ...base(), reason: value }));
    assert.throws(() => parseGrantCommand({ ...base(), evidence: value }));
  }
  for (const operationKey of ["", key + " ", "bad-key", "00000000-0000-0000-0000-000000000000"])
    assert.throws(() => parseGrantCommand({ ...base(), operationKey }));
});
test("revocation commands accept only their own action fields", () => {
  const { origin, evidence, ...input } = base();
  assert.equal(
    parseGrantCommand({ ...input, action: "revoke-capability" }).action,
    "revoke-capability",
  );
  assert.throws(() => parseGrantCommand({ ...input, action: ["revoke-capability"] }));
  const result = parseGrantCommand({ ...input, action: "revoke-source", sourceID: 8 });
  assert.equal(result.action === "revoke-source" && result.sourceID, 8);
  assert.throws(() => parseGrantCommand({ ...input, action: "revoke-source" }));
  assert.throws(() => parseGrantCommand({ ...input, action: "revoke-capability", evidence }));
  assert.throws(() =>
    parseGrantCommand({ ...input, action: "revoke-source", sourceID: 8, origin }),
  );
});
test("paging defaults to 25, caps at 100 and rejects ambiguous query forms", () => {
  assert.deepEqual(parseAccessPage(new URLSearchParams()), { page: 1, limit: 25 });
  assert.deepEqual(parseAccessPage(new URLSearchParams("page=2&limit=100")), {
    page: 2,
    limit: 100,
  });
  for (const query of [
    "page=0",
    "limit=101",
    "page=1.5",
    "page=1e2",
    "page=01",
    "page=+1",
    "page=1&page=2",
    "limit=1&limit=1",
    "unknown=1",
    "page=9007199254740992",
  ])
    assert.throws(() => parseAccessPage(new URLSearchParams(query)));
});
test("canonical body sorts nested objects while preserving arrays and primitive distinctions", () => {
  assert.equal(
    canonicalAccessBody({ b: [2, { z: false, a: null }], a: 1 }),
    '{"a":1,"b":[2,{"a":null,"z":false}]}',
  );
  assert.notEqual(canonicalAccessBody({ a: 1 }), canonicalAccessBody({ a: "1" }));
  for (const input of [
    { a: undefined },
    { a: NaN },
    { a: Infinity },
    { a: BigInt(1) },
    { a: () => 1 },
    new Date(),
    new Array(2),
  ])
    assert.throws(() => canonicalAccessBody(input));
  const cycle: { self?: unknown } = {};
  cycle.self = cycle;
  assert.throws(() => canonicalAccessBody(cycle));
});

test("evidence uses Unicode characters and rejects all ECMAScript trim-only whitespace", () => {
  assert.throws(() => parseGrantCommand({ ...base(), evidence: "𠀀".repeat(5) }));
  assert.equal(parseGrantCommand({ ...base(), evidence: "𠀀".repeat(2000) }).action, "grant");
  for (const space of [
    "\t",
    "\n",
    "\u00a0",
    "\u1680",
    "\u2003",
    "\u2028",
    "\u202f",
    "\u205f",
    "\u3000",
    "\ufeff",
  ])
    assert.throws(() => parseGrantCommand({ ...base(), reason: space.repeat(10) }));
});
