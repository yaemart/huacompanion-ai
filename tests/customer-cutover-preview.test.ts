import assert from "node:assert/strict";
import test from "node:test";
import {
  parseCutoverPreview,
  cutoverViewCount,
} from "../src/components/customer/cutover-preview.ts";
const preview = () => ({
  customerID: 4,
  expectedTrack: "legacy",
  baselineDigest: "a".repeat(64),
  asOf: "2026-12-02T00:00:00.000Z",
  links: [
    {
      legacyLinkID: 1,
      sourceDigest: "b".repeat(64),
      inquiryID: 8,
      caseIDs: [10, 11],
      conversationID: null,
      messageState: "unavailable",
    },
  ],
  cases: [10, 11],
  reviewCases: [10, 11],
  blocked: [],
});
test("cutover complete and empty previews preserve exact coverage", () => {
  const p = preview();
  assert.deepEqual(parseCutoverPreview(p, 4), p);
  assert.equal(cutoverViewCount(p as never), 3);
  const empty = { ...p, links: [], cases: [], reviewCases: [] };
  assert.deepEqual(parseCutoverPreview(empty, 4), empty);
  assert.equal(cutoverViewCount(empty as never), 0);
  const noCases = { ...p, links: [{ ...p.links[0], caseIDs: [] }], cases: [], reviewCases: [] };
  assert.ok(parseCutoverPreview(noCases, 4));
  assert.equal(cutoverViewCount(noCases as never), 1);
});
test("cutover shared sources deduplicate targets and accept set ordering", () => {
  const p = preview();
  p.links.push({ ...p.links[0], legacyLinkID: 2, caseIDs: [11, 10] });
  p.reviewCases.reverse();
  assert.ok(parseCutoverPreview(p, 4));
  assert.equal(cutoverViewCount(p as never), 3);
});
test("cutover rejects malformed fields and inconsistent complete sets", () => {
  const p = preview(),
    l = p.links[0];
  const cases: unknown[] = [
    null,
    [],
    {},
    { ...p, extra: true },
    { ...p, customerID: 5 },
    { ...p, expectedTrack: "v1" },
    { ...p, asOf: "bad" },
    { ...p, baselineDigest: "A".repeat(64) },
    { ...p, cases: [10] },
    { ...p, reviewCases: [11] },
    { ...p, reviewCases: [10, 10] },
    { ...p, links: [l, l] },
    { ...p, links: [{ ...l, caseIDs: [10, 10] }] },
    { ...p, links: [{ ...l, sourceDigest: "x" }] },
    { ...p, links: [{ ...l, legacyLinkID: 2147483648 }] },
    { ...p, links: [{ ...l, conversationID: 0 }] },
    { ...p, links: [{ ...l, messageState: "available" }] },
    { ...p, links: [{ ...l, extra: true }] },
    { ...p, links: [l, { ...l, legacyLinkID: 2, caseIDs: [10] }] },
    { ...p, links: [l, { ...l, legacyLinkID: 2, inquiryID: 9 }] },
    { ...p, blocked: [{ code: "capacity", referenceID: 4 }] },
    { ...p, links: Array.from({ length: 101 }, (_, i) => ({ ...l, legacyLinkID: i + 1 })) },
    { ...p, cases: Array.from({ length: 201 }, (_, i) => i + 1) },
  ];
  for (const v of cases) assert.equal(parseCutoverPreview(v, 4), undefined, JSON.stringify(v));
  for (const key of Object.keys(p)) {
    const missing = { ...p } as Record<string, unknown>;
    delete missing[key];
    assert.equal(parseCutoverPreview(missing, 4), undefined, key);
  }
});
test("cutover blocked preview has no partial coverage and validates block shape", () => {
  const p = {
    ...preview(),
    links: [],
    cases: [],
    reviewCases: [],
    blocked: [{ code: "capacity", referenceID: null }],
  };
  assert.ok(parseCutoverPreview(p, 4));
  for (const blocked of [
    [{ code: "unknown", referenceID: null }],
    [{ code: "capacity" }],
    [{ code: "capacity", referenceID: 0 }],
    [{ code: "capacity", referenceID: null, extra: 1 }],
  ])
    assert.equal(parseCutoverPreview({ ...p, blocked }, 4), undefined);
});
test("review1 rejects array enums without string coercion", () => {
  const p = preview();
  assert.equal(
    parseCutoverPreview({ ...p, links: [{ ...p.links[0], messageState: ["available"] }] }, 4),
    undefined,
  );
  assert.equal(
    parseCutoverPreview(
      {
        ...p,
        links: [],
        cases: [],
        reviewCases: [],
        blocked: [{ code: ["capacity"], referenceID: null }],
      },
      4,
    ),
    undefined,
  );
});
test("review2 conversation readability agrees per inquiry and has only one readable inquiry", () => {
  const p = preview();
  const a = { ...p.links[0], conversationID: 20, messageState: "available" };
  const b = { ...a, legacyLinkID: 2, messageState: "unavailable" };
  assert.equal(parseCutoverPreview({ ...p, links: [a, b] }, 4), undefined);
  const other = { ...a, legacyLinkID: 2, inquiryID: 9, caseIDs: [] };
  assert.equal(parseCutoverPreview({ ...p, links: [a, other] }, 4), undefined);
  assert.ok(
    parseCutoverPreview({ ...p, links: [a, { ...other, messageState: "unavailable" }] }, 4),
  );
  assert.ok(
    parseCutoverPreview(
      {
        ...p,
        links: [
          { ...a, messageState: "unavailable" },
          { ...other, messageState: "unavailable" },
        ],
      },
      4,
    ),
  );
  assert.ok(parseCutoverPreview({ ...p, links: [a, { ...a, legacyLinkID: 2 }] }, 4));
});
test("review3 rejects impossible or noncanonical preview dates and accepts leap day", () => {
  const p = preview();
  for (const asOf of ["2026-02-30T00:00:00.000Z", "2026-02-29T00:00:00.000Z", "1", "12/02/2026"])
    assert.equal(parseCutoverPreview({ ...p, asOf }, 4), undefined, asOf);
  assert.ok(parseCutoverPreview({ ...p, asOf: "2028-02-29T00:00:00.000Z" }, 4));
});
