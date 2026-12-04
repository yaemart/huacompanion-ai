import test from "node:test";
import assert from "node:assert/strict";
import { parseCapabilityCommand } from "../src/lib/capability-command.ts";
import { draftFixture } from "./helpers/capability-command-fixtures.ts";
const command = () => ({
  action: "create",
  operationKey: "00000000-0000-4000-8000-000000000001",
  expectedActorID: 4,
  teamID: 1,
  expectedRevision: 0,
  reason: "Fictional checked source",
  draft: draftFixture(),
});
test("capability commands normalize only editable fields into a stable draft intent", () => {
  const parsed = parseCapabilityCommand(command());
  assert.equal(parsed.operationKey, command().operationKey);
  assert.equal(parsed.definition?.team, 1);
  assert.equal(parsed.definition?.checkedBy, null);
  assert.equal(parsed.definition?.checkedAt, null);
  assert.equal(parsed.definition?.reviewState, "draft");
  assert.equal(parsed.definition?.accepting, "paused");
  const equivalent = {
    ...command(),
    operationKey: command().operationKey.toUpperCase(),
    reason: "  Fictional checked source  ",
    draft: Object.fromEntries(
      Object.entries({ ...draftFixture(), validFrom: "2026-12-01T08:00:00+08:00" }).reverse(),
    ),
  };
  assert.equal(JSON.stringify(parseCapabilityCommand(equivalent)), JSON.stringify(parsed));
});
test("all five capability actions have exact identity, revision and draft shapes", () => {
  for (const action of ["revise", "verify", "reject", "pause"]) {
    const { draft, ...base } = command();
    const value = {
      ...base,
      action,
      id: 8,
      expectedRevision: 1,
      ...(action === "revise" ? { draft } : {}),
    };
    assert.equal(parseCapabilityCommand(value).action, action);
    assert.equal(parseCapabilityCommand(value).id, 8);
    assert.equal(!!parseCapabilityCommand(value).definition, action === "revise");
  }
});
test("malformed capability intents reject extra fields, unsafe IDs and server-derived evidence", () => {
  for (const change of [
    { action: "delete" },
    { operationKey: "bad" },
    { expectedActorID: "4" },
    { expectedActorID: 0 },
    { teamID: 2147483648 },
    { expectedRevision: 1 },
    { expectedRevision: 0.5 },
    { id: 8 },
    { reason: " " },
    { reason: "x".repeat(2001) },
    { reason: "你".repeat(12000) },
    { costMinor: 1 },
    { draft: { ...draftFixture(), checkedBy: 4 } },
    { draft: { ...draftFixture(), team: 1 } },
    { draft: { ...draftFixture(), accepting: "open" } },
    { draft: { ...draftFixture(), owner: { id: 3 } } },
    { draft: { ...draftFixture(), staff: { id: 2 } } },
    { draft: { ...draftFixture(), languages: ["en", "en"] } },
    { draft: { ...draftFixture(), provider: 9 } },
    { draft: { ...draftFixture(), actionCode: "rental-needs" } },
  ])
    assert.throws(() => parseCapabilityCommand({ ...command(), ...change }));
  const languages = ["en", "zh"];
  Reflect.deleteProperty(languages, 1);
  assert.throws(() =>
    parseCapabilityCommand({ ...command(), draft: { ...draftFixture(), languages } }),
  );
  assert.throws(() => parseCapabilityCommand(Object.create(command())));
});
test("non-create capability intents require original positive revision and no extra draft", () => {
  const { draft, ...base } = command();
  for (const change of [
    { id: undefined },
    { expectedRevision: 0 },
    { expectedRevision: Number.MAX_SAFE_INTEGER + 1 },
    { draft },
  ])
    assert.throws(() =>
      parseCapabilityCommand({ ...base, action: "verify", id: 8, expectedRevision: 1, ...change }),
    );
});

test("raw body cap, symbol fields and actual JSON nulls cannot bypass capability intent validation", () => {
  assert.throws(() => parseCapabilityCommand({ ...command(), reason: " ".repeat(33000) + "ok" }));
  assert.throws(() => parseCapabilityCommand({ ...command(), [Symbol("hidden")]: 1 }));
  assert.throws(() =>
    parseCapabilityCommand({ ...command(), draft: { ...draftFixture(), languages: ["en", null] } }),
  );
  assert.equal(
    parseCapabilityCommand({ ...command(), draft: { ...draftFixture(), backup: null } }).definition
      ?.backup,
    null,
  );
});

test("create and revise require every draft field as an own non-undefined value", () => {
  for (const action of ["create", "revise"]) {
    const base = {
      ...command(),
      action,
      ...(action === "revise" ? { id: 8, expectedRevision: 1 } : {}),
    };
    for (const key of Object.keys(draftFixture())) {
      const missing = { ...draftFixture() };
      Reflect.deleteProperty(missing, key);
      assert.throws(
        () => parseCapabilityCommand({ ...base, draft: missing }),
        `missing ${action}.${key}`,
      );
      assert.throws(
        () => parseCapabilityCommand({ ...base, draft: { ...draftFixture(), [key]: undefined } }),
        `undefined ${action}.${key}`,
      );
    }
    const explicit = {
      ...draftFixture(),
      provider: null,
      backup: null,
      qualificationBasis: null,
      validFrom: null,
      validUntil: null,
      reviewDueAt: null,
    };
    assert.equal(
      parseCapabilityCommand({ ...base, draft: explicit }).definition?.qualificationBasis,
      null,
    );
  }
});
