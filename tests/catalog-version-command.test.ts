import test from "node:test";
import assert from "node:assert/strict";
import { parseCatalogIntent as parse } from "../src/lib/catalog-version-command.ts";
import { normalizeVersionRecord } from "../src/lib/catalog-version-storage.ts";
import { versionRecord } from "./helpers/version-storage-fixtures.ts";
import { versionIntent } from "./helpers/version-command-fixtures.ts";

test("canonical actor/team intent preserves old command parser and stable equivalent inputs", () => {
  const body = versionIntent();
  const before = JSON.stringify(body);
  const parsed = parse(body);
  assert.equal(parsed.expectedActorID, 2);
  assert.equal(parsed.command.operationKey, body.command.operationKey.toLowerCase());
  assert.equal(parsed.command.reason, "Fictional maintenance");
  assert.equal(JSON.stringify(body), before);
  const other = structuredClone(body);
  other.command.draft.validFrom = "2027-01-01T00:00:00.123Z";
  assert.deepEqual(parse(other), parsed);
});
test("outer and native IDs reject forged fields, relations and cross-team draft", () => {
  for (const patch of [
    { extra: true },
    { expectedActorID: "2" },
    { teamID: { id: 1 } },
    { teamID: 2147483648 },
    { teamID: 2 },
  ])
    assert.throws(() => parse({ ...versionIntent(), ...patch }));
  assert.throws(() =>
    parse({ ...versionIntent(), command: { ...versionIntent().command, owner: 2 } }),
  );
  for (const target of [2147483648, "1", { id: 1 }])
    assert.throws(() =>
      parse({
        ...versionIntent(),
        command: {
          kind: "price",
          action: "submit",
          target,
          expectedRevision: 1,
          operationKey: versionIntent().command.operationKey,
          reason: "Fictional",
        },
      }),
    );
});
test("all writes need reasons and bounded original body", () => {
  for (const reason of [undefined, "", " ", 3, "x".repeat(2001)])
    assert.throws(() =>
      parse({ ...versionIntent(), command: { ...versionIntent().command, reason } }),
    );
  assert.throws(() =>
    parse({
      ...versionIntent(),
      command: {
        ...versionIntent().command,
        draft: { ...versionIntent().command.draft, taxNote: "\u0001".repeat(300000) },
      },
    }),
  );
});
test("missing editable/nested fields and undefined cannot clear data", () => {
  for (const kind of ["price", "cost"] as const) {
    const body = versionIntent(kind);
    for (const key of Object.keys(body.command.draft)) {
      const changed = structuredClone(body);
      delete changed.command.draft[key];
      assert.throws(() => parse(changed), key);
    }
  }
  const cost = versionIntent("cost");
  const labor = cost.command.draft.labor as Record<string, Record<string, unknown>>;
  delete labor.presale.hourlyMinor;
  assert.throws(() => parse(cost));
  const price = versionIntent();
  (price.command.draft.scopeSnapshot as Record<string, unknown>).included = undefined;
  assert.throws(() => parse(price));
});
test("cost references are explicit pairs and have PG numeric IDs", () => {
  for (const patch of [
    { subjectType: null },
    { subjectID: null },
    { subjectID: 2147483648 },
    { capabilityID: { id: 3 } },
  ]) {
    const body = versionIntent("cost");
    assert.throws(() =>
      parse({ ...body, command: { ...body.command, draft: { ...body.command.draft, ...patch } } }),
    );
  }
});
test("stored read validation accepts history without enabling create or bypassing canonical checks", () => {
  const row = { ...versionRecord(), state: "review", revision: 7 };
  assert.throws(() => normalizeVersionRecord("price", row));
  assert.equal(normalizeVersionRecord("price", row, "read").revision, 7);
  assert.throws(() =>
    normalizeVersionRecord(
      "price",
      { ...row, definition: { ...row.definition, scopeRevision: "b".repeat(64) } },
      "read",
    ),
  );
});
