import test from "node:test";
import assert from "node:assert/strict";
import { normalizeCapability, capabilityUsable } from "../src/lib/provider-capabilities.ts";
import { validateVersionDraft } from "../src/lib/catalog-pricing.ts";
import { capabilityFixture } from "./helpers/capability-fixtures.ts";

const request = () => ({
  productKey: "sh-driving-assistance",
  actionCode: "driving-materials",
  city: "shanghai",
  language: "en",
  startsAt: "2026-12-05T00:00Z",
  endsAt: "2026-12-05T01:00Z",
  now: "2026-12-04T00:00Z",
  requireBackup: false,
});
const candidate = () => ({
  id: 8,
  definition: capabilityFixture(),
  subject: { kind: "staff" as const, id: 2, team: 1, active: true },
  owner: { id: 3, team: 1, active: true },
});

test("staff and internal-only providers qualify for the exact action independently of public display", () => {
  assert.deepEqual(capabilityUsable(candidate(), request()), { eligible: true, reasons: [] });
  for (const publicApproved of [false, true]) {
    const value = {
      ...candidate(),
      definition: { ...capabilityFixture(), subjectType: "provider", staff: null, provider: 6 },
      subject: { kind: "provider", id: 6, team: 1, status: "verified", publicApproved },
    };
    assert.deepEqual(capabilityUsable(value, request()), { eligible: true, reasons: [] });
  }
});

test("definition normalization keeps only IDs, clones languages and permits incomplete drafts", () => {
  const source = { ...capabilityFixture(), owner: { id: 3, phone: "not projected" } };
  const result = normalizeCapability(source);
  assert.equal(result.owner, 3);
  assert.notEqual(result.languages, source.languages);
  assert.equal(result.validFrom, "2026-12-01T00:00:00.000Z");
  const draft = {
    ...capabilityFixture(),
    reviewState: "draft",
    qualificationBasis: null,
    checkedBy: null,
    checkedAt: null,
    validFrom: null,
    validUntil: null,
    reviewDueAt: null,
  };
  assert.equal(normalizeCapability(draft).checkedAt, null);
  assert.equal(capabilityUsable({ ...candidate(), definition: draft }, request()).eligible, false);
});

test("malformed definitions cannot substitute labels, duplicate languages or fake verification", () => {
  for (const change of [
    { actionCode: "rental-needs" },
    { productKey: "unknown" },
    { city: "beijing" },
    { languages: [] },
    { languages: ["en", "en"] },
    { languages: ["unknown"] },
    { subjectType: "staff", staff: 2, provider: 6 },
    { subjectType: "staff", staff: null },
    { team: 0 },
    { owner: 2147483648 },
    { checkedAt: "2026-02-29T00:00Z" },
    { checkedAt: null },
    { qualificationBasis: " " },
    { reviewDueAt: "2026-11-30T00:00Z" },
    { validUntil: "2026-12-01T00:00Z" },
    { checkedBy: null },
    { privateFile: "not allowed" },
  ])
    assert.throws(() => normalizeCapability({ ...capabilityFixture(), ...change }));
});

test("paused, expired, future-checked and unverified capability never qualifies", () => {
  for (const change of [
    { accepting: "paused" },
    { reviewState: "rejected" },
    { reviewState: "draft" },
    { validUntil: "2026-12-05T01:00Z" },
    { validFrom: "2026-12-05T00:00:00.001Z" },
    { reviewDueAt: "2026-12-05T01:00Z" },
    { checkedAt: "2026-12-04T00:00:00.001Z" },
  ])
    assert.equal(
      capabilityUsable(
        { ...candidate(), definition: { ...capabilityFixture(), ...change } },
        request(),
      ).eligible,
      false,
    );
});

test("current subject and owner must match identity, team and active cooperation", () => {
  for (const change of [
    { subject: { ...candidate().subject, active: false } },
    { subject: { ...candidate().subject, team: 2 } },
    { subject: { ...candidate().subject, id: 7 } },
    { owner: { id: 3, team: 1, active: false } },
    { owner: { id: 7, team: 1, active: true } },
    { owner: { id: 3, team: 2, active: true } },
  ])
    assert.equal(capabilityUsable({ ...candidate(), ...change }, request()).eligible, false);
  const provider = {
    ...candidate(),
    definition: { ...capabilityFixture(), subjectType: "provider", staff: null, provider: 6 },
    subject: { kind: "provider", id: 6, team: 1, status: "paused", publicApproved: true },
  };
  assert.equal(capabilityUsable(provider, request()).eligible, false);
  assert.equal(
    capabilityUsable(
      { ...provider, subject: { ...provider.subject, status: { toString: () => "verified" } } },
      request(),
    ).eligible,
    false,
  );
});

test("request scope, future window and required backup fail closed without leaking evidence", () => {
  for (const change of [
    { language: "fr" },
    { actionCode: "driving-translation" },
    { city: "beijing" },
    { startsAt: "2026-12-03T00:00Z" },
    { endsAt: "2026-12-05T00:00Z" },
    { now: "bad" },
    { requireBackup: "false" },
    { requireBackup: true },
  ]) {
    const result = capabilityUsable(candidate(), { ...request(), ...change });
    assert.equal(result.eligible, false);
    assert.deepEqual(Object.keys(result).sort(), ["eligible", "reasons"]);
    assert.ok(!JSON.stringify(result).includes("Fictional"));
  }
});

test("required backup matches its exact reference and qualifies for the same request once", () => {
  const backup = {
    ...candidate(),
    id: 9,
    definition: { ...capabilityFixture(), staff: 5, backup: null },
    subject: { ...candidate().subject, id: 5 },
  };
  const req = { ...request(), requireBackup: true };
  assert.equal(capabilityUsable(candidate(), req, backup).eligible, true);
  for (const value of [
    { ...backup, id: 8 },
    { ...backup, id: 10 },
    { ...backup, owner: { ...backup.owner, active: false } },
    { ...backup, definition: { ...backup.definition, accepting: "paused" } },
    {
      ...backup,
      definition: { ...backup.definition, team: 2 },
      subject: { ...backup.subject, team: 2 },
      owner: { ...backup.owner, team: 2 },
    },
  ])
    assert.equal(capabilityUsable(candidate(), req, value).eligible, false);
});

test("required backup cannot be another record for the same executing staff or provider", () => {
  const req = { ...request(), requireBackup: true };
  const primary = candidate();
  const backup = {
    ...primary,
    id: 9,
    definition: { ...primary.definition, backup: null },
  };
  assert.equal(capabilityUsable(primary, req, backup).eligible, false);
  const provider = (value: typeof primary | typeof backup, id = 6) => ({
    ...value,
    definition: { ...value.definition, subjectType: "provider", staff: null, provider: id },
    subject: { kind: "provider", id, team: 1, status: "verified" },
  });
  assert.equal(capabilityUsable(provider(primary), req, provider(backup)).eligible, false);
  assert.equal(capabilityUsable(provider(primary), req, provider(backup, 7)).eligible, true);
  assert.equal(
    capabilityUsable(primary, req, {
      ...backup,
      definition: { ...backup.definition, staff: 5 },
      subject: { ...backup.subject, id: 5 },
    }).eligible,
    true,
    "distinct executors may share the same Hua owner",
  );
});

test("sparse languages and missing or malformed request scope never qualify", () => {
  const languages = ["en", "fr", "zh"];
  Reflect.deleteProperty(languages, 1);
  assert.equal(
    capabilityUsable(
      { ...candidate(), definition: { ...capabilityFixture(), languages } },
      { ...request(), language: undefined },
    ).eligible,
    false,
  );
  assert.throws(() => normalizeCapability({ ...capabilityFixture(), languages }));
  for (const key of ["productKey", "actionCode", "city", "language"]) {
    for (const value of [undefined, null, 1, ""]) {
      assert.equal(capabilityUsable(candidate(), { ...request(), [key]: value }).eligible, false);
    }
  }
});

test("catalog timestamps reject non-round-trippable UTC years and retain lossless milliseconds", () => {
  const common = {
    productKey: "sh-driving-assistance",
    actionCode: "driving-materials",
    teamID: 1,
    currency: "CNY",
    unit: "per-action",
  };
  for (const validFrom of [
    "0000-01-01T00:00Z",
    "0001-01-01T00:00+14:00",
    "9999-12-31T23:59:59-05:00",
  ]) {
    assert.throws(() => validateVersionDraft("price", { ...common, validFrom }, false));
  }
  const normalized = normalizeCapability({
    ...capabilityFixture(),
    checkedAt: "2026-12-01T08:00:00.001000+08:00",
  });
  assert.equal(normalized.checkedAt, "2026-12-01T00:00:00.001Z");
  assert.deepEqual(normalizeCapability(normalized), normalized);
});
