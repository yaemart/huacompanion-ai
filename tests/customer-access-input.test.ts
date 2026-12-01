import assert from "node:assert/strict";
import test from "node:test";
import { tsImport } from "tsx/esm/api";
const { parseAccessCommand } = (await tsImport(
  "../src/server/customer/access-input.ts",
  import.meta.url,
)) as typeof import("../src/server/customer/access-input");
const command = {
  action: "revoke-imported-link",
  customerID: 1,
  legacyLinkID: 2,
  expectedDigest: "a".repeat(64),
  operationKey: "9A2879CA-9EBF-471A-BC5C-94AA3C7CBAC3",
  expectedActorID: 3,
  reason: "  Explicit imported source review  ",
};
test("imported revoke normalizes only canonical UUID and evidence", () => {
  assert.deepEqual(parseAccessCommand(command), {
    ...command,
    operationKey: command.operationKey.toLowerCase(),
    reason: command.reason.trim(),
  });
});
test("imported revoke rejects unknown fields, prototypes and nonnumeric IDs", () => {
  for (const bad of [
    null,
    [],
    { ...command, force: true },
    Object.assign(new Date(), command),
    { ...command, legacyLinkID: "2" },
    { ...command, legacyLinkID: 0 },
    { ...command, legacyLinkID: 2147483648 },
    { ...command, expectedDigest: "A".repeat(64) },
    { ...command, reason: "short" },
  ])
    assert.throws(() => parseAccessCommand(bad), { status: 400 });
});
test("access union rejects unknown actions and oversized grant IDs", () => {
  const grant = {
    action: "grant",
    operationKey: command.operationKey,
    expectedActorID: 3,
    customerID: 1,
    target: { kind: "inquiry", id: 2147483648 },
    capability: "view",
    expected: { view: 0, confirm: 0 },
    reason: command.reason,
    evidence: command.reason,
    origin: { kind: "independent" },
  };
  assert.throws(() => parseAccessCommand({ ...command, action: "unexpected" }), { status: 400 });
  assert.throws(() => parseAccessCommand(grant), { status: 400 });
  assert.equal(
    parseAccessCommand({ ...grant, target: { kind: "inquiry", id: 2 } }).action,
    "grant",
  );
});
test("access union retains strict cutover confirmation parsing", () => {
  const cut = {
    action: "apply-cutover",
    operationKey: command.operationKey,
    expectedActorID: 3,
    customerID: 1,
    baselineDigest: "b".repeat(64),
    reason: command.reason,
    confirmations: [],
  };
  assert.equal(parseAccessCommand(cut).action, "apply-cutover");
  assert.throws(() => parseAccessCommand({ ...cut, confirmations: Array(1) }), { status: 400 });
});

test("imported numeric ID guard rejects nested and cyclic values before traversal", () => {
  let nested: unknown = 0;
  for (let n = 0; n < 7000; n++) nested = [nested];
  const cyclic: unknown[] = [];
  cyclic.push(cyclic);
  for (const legacyLinkID of [nested, cyclic])
    assert.throws(() => parseAccessCommand({ ...command, legacyLinkID }), { status: 400 });
});

test("access command preserves safe-integer expected versions while IDs stay int32", () => {
  const revoke = {
    action: "revoke-capability",
    customerID: 1,
    expectedActorID: 3,
    operationKey: command.operationKey,
    target: { kind: "service-case", id: 2 },
    capability: "view",
    reason: command.reason,
    expected: { view: 2147483648, confirm: 3 },
  };
  const parsed = parseAccessCommand(revoke);
  assert.ok("expected" in parsed);
  assert.deepEqual(parsed.expected, { view: 2147483648, confirm: 3 });
  for (const bad of [
    { ...revoke, customerID: 2147483648 },
    { ...revoke, expected: { view: Number.MAX_SAFE_INTEGER + 1, confirm: 3 } },
  ])
    assert.throws(() => parseAccessCommand(bad));
});
