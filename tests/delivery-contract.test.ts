import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyItemization, parseItemizeCommand } from "../src/lib/delivery-contract.ts";
import { quoteContractFingerprintV3 } from "../src/lib/quote-v3-contract.ts";
import { quoteV3ContractFixture } from "./helpers/quote-v3-contract-fixture.ts";

const operationKey = "abcdef01-abcd-4abc-8abc-abcdef012345";
const otherDigest = "0".repeat(64);
const empty = { batch: null, rows: [] };

function fixture(
  count = 3,
  configure?: (quote: ReturnType<typeof quoteV3ContractFixture>) => void,
) {
  const quote = { ...quoteV3ContractFixture(), status: "accepted" };
  const example = quote.lines[0];
  quote.lines = Array.from({ length: count }, (_, i) => ({
    ...example,
    lineId: `12345678-1234-4234-8234-${String(i + 1).padStart(12, "0")}`,
    quantity: i + 5,
    unit: "per-hour",
    priceSnapshot: { ...example.priceSnapshot, unit: "per-hour" },
  }));
  configure?.(quote);
  quote.totalMinor = quote.lines.reduce((total, line) => total + line.quantity * line.unitMinor, 0);
  quote.contractFingerprint = quoteContractFingerprintV3(quote);
  const origin = {
    caseID: quote.serviceCase,
    quoteID: quote.id,
    quoteRevision: quote.revision,
    contractFingerprint: quote.contractFingerprint,
  };
  const confirmation = { ...origin, action: "confirm", eventID: 10 };
  const source = { caseID: origin.caseID, acceptedQuoteID: origin.quoteID, quote, confirmation };
  const batch = { ...origin, id: 22, confirmationEventID: confirmation.eventID };
  const rows = quote.lines.map(({ lineId, quantity, unit }, i) => ({
    ...origin,
    batchID: batch.id,
    itemID: i + 100,
    lineId,
    quantity,
    unit,
  }));
  const command = {
    ...origin,
    protocol: "delivery-itemize-v1",
    expectedCaseRevision: 4,
    expectedActorID: 23,
    operationKey,
  };
  return { source, batch, rows, command };
}

test("a verified confirmation is pending without delivery records, including older price windows", () => {
  const { source } = fixture();
  assert.equal(classifyItemization(source, empty), "pending");
  assert.equal(classifyItemization(source, empty), "pending");
});

for (const count of [1, 3, 30]) {
  test(`one binding per original line at ${count} lines regardless of hours or ordering`, () => {
    const { source, batch, rows } = fixture(count);
    const bindings = { batch, rows: rows.toReversed() };
    const before = structuredClone({ source, bindings });
    assert.equal(classifyItemization(source, bindings), "itemized");
    assert.deepEqual({ source, bindings }, before);
  });
}

test("mixed staff, supplier and professional actions retain their original billing units", () => {
  const { source, batch, rows } = fixture(3, (quote) => {
    const parties = [
      ["direct", "staff", "Fictional coordinator", "per-action"],
      ["supplier", "provider", "Fictional translator", "per-hour"],
      ["professional-coordination", "provider", "Fictional institution", "per-action"],
    ] as const;
    for (const [index, [fulfillment, kind, name, unit]] of parties.entries()) {
      const line = quote.lines[index];
      line.fulfillment = fulfillment;
      line.responsibilitySnapshot = {
        ...line.responsibilitySnapshot,
        execution: { kind, name, duty: line.label },
      };
      line.unit = unit;
      line.priceSnapshot.unit = unit;
    }
  });
  assert.equal(
    classifyItemization(source, { batch, rows: [rows[2], rows[0], rows[1]] }),
    "itemized",
  );
  const wrongUnit = [{ ...rows[0], unit: "per-hour" }, rows[1], rows[2]];
  assert.equal(classifyItemization(source, { batch, rows: wrongUnit }), "needs-review");
});

test("a missing or inconsistent accepted contract or confirmation requires reconciliation", () => {
  const { source } = fixture();
  const { quote, confirmation } = source;
  for (const bad of [
    null,
    { ...source, caseID: 8 },
    { ...source, acceptedQuoteID: 52 },
    { ...source, confirmation: null },
    ...[1, 2].map((lineFormat) => ({ ...source, quote: { ...quote, lineFormat } })),
    ...["draft", "sent", "withdrawn", "superseded"].map((status) => ({
      ...source,
      quote: { ...quote, status },
    })),
    { ...source, quote: { ...quote, lines: [] } },
    { ...source, quote: { ...quote, lines: Array(31).fill(quote.lines[0]) } },
    { ...source, quote: { ...quote, lines: [quote.lines[0], quote.lines[0]] } },
    { ...source, quote: { ...quote, terms: "modified" } },
    { ...source, quote: { ...quote, contractFingerprint: otherDigest } },
    ...[
      { caseID: 18 },
      { quoteID: 52 },
      { quoteRevision: 1 },
      { contractFingerprint: otherDigest },
      { action: "send" },
      { eventID: 0 },
    ].map((change) => ({
      ...source,
      confirmation: { ...confirmation, ...change },
    })),
  ]) {
    assert.equal(classifyItemization(bad, empty), "needs-review");
  }
});

test("incomplete batches, orphan rows and mismatched parent or confirmation never become actionable", () => {
  const { source, batch, rows } = fixture();
  for (const bad of [
    undefined,
    {},
    { batch },
    { rows: [] },
    { batch: null, rows },
    { batch, rows: [] },
    { batch, rows: rows.slice(1) },
    ...[
      { caseID: 18 },
      { quoteID: 52 },
      { quoteRevision: 1 },
      { contractFingerprint: otherDigest },
      { confirmationEventID: 11 },
      { id: 23 },
    ].map((change) => ({ batch: { ...batch, ...change }, rows })),
  ]) {
    assert.equal(classifyItemization(source, bad), "needs-review");
  }
});

test("each row must bind a distinct item to the exact original line, quantity and unit", () => {
  const { source, batch, rows } = fixture();
  for (const change of [
    { batchID: batch.id + 1 },
    { caseID: 18 },
    { quoteID: 52 },
    { quoteRevision: 1 },
    { contractFingerprint: otherDigest },
    { lineId: rows[1].lineId },
    { lineId: operationKey },
    { itemID: rows[1].itemID },
    { itemID: 0 },
    { quantity: 1 },
    { unit: "per-action" },
  ]) {
    const altered = [{ ...rows[0], ...change }, ...rows.slice(1)];
    assert.equal(classifyItemization(source, { batch, rows: altered }), "needs-review");
  }
  assert.equal(classifyItemization(source, { batch, rows: [...rows, rows[0]] }), "needs-review");
});

test("malformed row collections including sparse arrays cannot stand in for absence or completeness", () => {
  const { source, batch, rows } = fixture();
  const sparse = rows.slice();
  delete sparse[1];
  let invoked = false;
  const accessor = rows.slice();
  Object.defineProperty(accessor, "0", {
    get() {
      invoked = true;
      return rows[0];
    },
  });
  for (const invalid of [null, {}, sparse, accessor, Object.assign([], { extra: true })]) {
    assert.equal(classifyItemization(source, { batch, rows: invalid }), "needs-review");
  }
  assert.equal(
    classifyItemization(source, { batch: null, rows: Object.assign([], { extra: 1 }) }),
    "needs-review",
  );
  assert.equal(invoked, false);
});

test("itemize command has eight mandatory fields and a canonical operation key", () => {
  const { command } = fixture();
  assert.deepEqual(
    parseItemizeCommand({ ...command, operationKey: operationKey.toUpperCase() }),
    command,
  );
  for (const key of Object.keys(command)) {
    const raw: Record<string, unknown> = { ...command };
    delete raw[key];
    assert.throws(() => parseItemizeCommand(raw));
  }
});

test("malformed identity, revision, protocol, fingerprint and operation key are rejected", () => {
  const { command } = fixture();
  for (const change of [
    { protocol: "quote-v3" },
    { expectedActorID: 2147483648 },
    { caseID: "17" },
    { quoteID: 0 },
    { expectedCaseRevision: 0 },
    { quoteRevision: 1.5 },
    { quoteRevision: Number.MAX_SAFE_INTEGER + 1 },
    { contractFingerprint: "A".repeat(64) },
    { operationKey: "retry" },
  ])
    assert.throws(() => parseItemizeCommand({ ...command, ...change }));
});

test("itemization never accepts client-supplied rows, execution details or extra properties", () => {
  const { command } = fixture();
  for (const key of [
    "lines",
    "quantity",
    "unit",
    "responsibility",
    "execution",
    "confirmation",
    "owner",
    "itemID",
  ]) {
    assert.throws(() => parseItemizeCommand({ ...command, [key]: null }));
  }
  assert.throws(() => parseItemizeCommand(Object.assign(Object.create(command), command)));
  assert.throws(() => parseItemizeCommand({ ...command, [Symbol("extra")]: true }));
});
