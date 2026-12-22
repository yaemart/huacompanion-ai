import test from "node:test";
import assert from "node:assert/strict";
import { newCopyDraft, type CopyDraft } from "../src/components/business/quote-v3/copy-draft.ts";
import {
  blankRole,
  manualParty,
  emptyAgreement,
  type Role,
} from "../src/components/business/quote-v3/copy-agreement.ts";
import { newPricing } from "../src/components/business/quote-v3/copy-pricing.ts";
import { prepareCopyContract } from "../src/components/business/quote-v3/copy-contract.ts";
import { quoteV3ContractFixture } from "./helpers/quote-v3-contract-fixture.ts";
import type { QuoteV3Public } from "../src/lib/quote-v3-types.ts";

const now = "2027-01-01T00:00:00.000Z";
const revision = "2026-12-13T08:00:00.012Z";
const key = "ae3ca4c7-2d7a-4d70-bc47-b3ea9fa18a83";
const scope = { actorID: 1, caseID: 2, caseRevision: 3, manager: true };
const price = { id: 10, priceMode: "from" as const, baseMinor: 9900, currency: "CNY" as const };
const selection = { price, capabilityID: 5, catalogReference: "a".repeat(64), costVersionID: 19 };
function setup() {
  const draft: CopyDraft = newCopyDraft({
    ...quoteV3ContractFixture(),
    updatedAt: revision,
  } as QuoteV3Public & { updatedAt: string });
  draft.expiresAt = "2027-01-04T09:15:00.123";
  draft.termsNote = "Reviewed copy";
  const a = emptyAgreement();
  const executor = { key: "cap:5/staff:6", name: "Worker", reference: "a".repeat(64) };
  const party = (key: string, name: string) => ({
    ...blankRole,
    key,
    name,
    basis: "internal authority",
    duty: "public responsibility",
  });
  a.roles.execution = { ...party(executor.key, executor.name), ...executor };
  for (const role of ["contracting", "payee", "huaCommitment"] as Role[])
    a.roles[role] = party("company", "Hua");
  a.roles.undertaking = { ...party("manual", manualParty.name), manual: "Local firm" };
  a.roles.aftercare = party("staff:6", "Worker");
  a.roles.beneficiary = party("provider:7", "Supplier");
  Object.assign(a, {
    method: "hua-collects-for-third-party",
    limits: "only these tasks",
    fee: "separate",
    deposit: "none",
    reason: "private collection basis",
    note: "public collection note",
  });
  draft.read = {
    seq: 1,
    directory: {
      company: "Hua",
      collect: true,
      members: [
        { key: "provider:7", name: "Supplier" },
        { key: "staff:6", name: "Worker" },
      ],
    },
  };
  const line = draft.lines[0];
  draft.lines = [line];
  Object.assign(line, {
    productKey: "sh-arrival-assistance",
    actionCode: "arrival-checklist",
    unit: "per-action",
    language: "en",
    fulfillment: "direct",
    startsAt: "2027-01-02T08:00",
    endsAt: "2027-01-02T10:00",
    quantity: "2",
    pricing: {
      ...newPricing(10),
      amount: "0",
      conditions: "this window",
      reason: "price basis",
      note: "price note",
    },
    agreement: a,
    checked: { seq: 1, choices: [executor], priceID: 10 },
  });
  return draft;
}
test("full create intent binds original source, date, exact fee rows, disclosures and selected cost ID", () => {
  const draft = setup();
  const cmd = prepareCopyContract(draft, scope, () => selection, key, now);
  assert.equal(cmd.operationKey, key);
  assert.deepEqual(cmd.source, draft.source);
  assert.equal(cmd.expectedCaseRevision, 3);
  assert.equal(cmd.quote.expiresAt, "2027-01-04T01:15:00.123Z");
  const l = cmd.quote.lines[0];
  assert.equal(l.clientLineKey, draft.lines[0].key);
  assert.deepEqual(l.responsibility.undertaking, {
    kind: "manual",
    name: "Local firm",
    basisRef: "internal authority",
    duty: "public responsibility",
  });
  assert.equal(l.paymentArrangement.collection?.beneficiary.id, 7);
  assert.equal(l.paymentArrangement.collection?.customerNote, "public collection note");
  assert.equal(l.responsibility.huaCommitment.limitations, "only these tasks");
  assert.deepEqual(l.adjustment, {
    unitMinor: 0,
    reason: "price basis",
    customerNote: "price note",
  });
  assert.equal(l.costVersionID, 19);
  assert.equal(l.selection?.catalog, selection.catalogReference);
  assert.deepEqual(l.selection?.names, [
    "Worker",
    "Local firm",
    "Hua",
    "Hua",
    "Worker",
    "Hua",
    "Supplier",
  ]);
  assert.doesNotMatch(JSON.stringify(cmd), /unitCostMinor|definitionDigest|cap:5|baseMinor/);
});
test("ordinary or unknown cost is omitted; expired windows, incomplete roles and withdrawn selections cannot save", () => {
  const draft = setup();
  assert.ok(
    !Object.hasOwn(
      prepareCopyContract(
        draft,
        { ...scope, manager: false },
        () => ({ ...selection, costVersionID: undefined }),
        key,
        now,
      ).quote.lines[0],
      "costVersionID",
    ),
  );
  assert.throws(() =>
    prepareCopyContract(draft, { ...scope, manager: false }, () => selection, key, now),
  );
  assert.throws(() => prepareCopyContract(draft, scope, () => undefined, key, now));
  assert.throws(() =>
    prepareCopyContract(draft, scope, () => ({ ...selection, capabilityID: 9 }), key, now),
  );
  assert.throws(() =>
    prepareCopyContract(draft, scope, () => selection, key, "2027-01-03T00:00:00.000Z"),
  );
  delete draft.lines[0].agreement!.roles.aftercare;
  assert.throws(() => prepareCopyContract(draft, scope, () => selection, key, now));
});
test("fixed catalog prices retain null adjustment and all lines count toward the total bound", () => {
  const draft = setup(),
    selected = {
      ...selection,
      price: { ...price, priceMode: "fixed" as const, baseMinor: 100000000 },
    };
  draft.lines[0].pricing = newPricing(10);
  draft.lines[0].quantity = "10";
  assert.equal(
    prepareCopyContract(draft, scope, () => selected, key, now).quote.lines[0].adjustment,
    null,
  );
  draft.lines.push({ ...draft.lines[0], key: "additional", quantity: "1" });
  assert.throws(() => prepareCopyContract(draft, scope, () => selected, key, now));
});

test("a previously requested cost cannot become unknown until the employee changes the decision", () => {
  const draft = setup();
  const missing = { ...selection, costVersionID: undefined };
  draft.lines[0].requireSelectedCost = true;
  assert.throws(() => prepareCopyContract(draft, scope, () => missing, key, now));
  draft.lines[0].requireSelectedCost = false;
  const intent = prepareCopyContract(draft, scope, () => missing, key, now);
  assert.ok(!Object.hasOwn(intent.quote.lines[0], "costVersionID"));
  assert.ok(!JSON.stringify(intent).includes("requireSelectedCost"));
});

test("first quote carries 30 newly keyed payment rows, repricing cannot inherit their consent", async () => {
  const { makeRow, paymentBasis } = await import("../src/components/finance/draft.ts");
  const draft = setup();
  delete draft.source;
  const original = draft.lines[0];
  draft.lines = Array.from({ length: 30 }, () => {
    const row = structuredClone(original);
    row.key = crypto.randomUUID();
    row.payment = {
      ...makeRow(paymentBasis(row.key, "CNY", 0, row.agreement!)!),
      publicNote: "明确免收",
    };
    return row;
  });
  const save = () =>
    prepareCopyContract(draft, { ...scope, finance: { version: 0 } }, () => selection, key, now);
  const cmd = save();
  assert.ok(!("source" in cmd));
  assert.ok("paymentPlan" in cmd && cmd.paymentPlan);
  assert.deepEqual(
    cmd.paymentPlan.lines.map((l) => l.clientLineKey),
    cmd.quote.lines.map((l) => l.clientLineKey),
  );
  assert.equal(cmd.paymentPlan.lines.length, 30);
  assert.doesNotMatch(JSON.stringify(cmd.paymentPlan), /approval|jointDigest|signature|evidence/);
  draft.lines[0].pricing!.amount = "20";
  assert.throws(save, /付款计划/);
});
