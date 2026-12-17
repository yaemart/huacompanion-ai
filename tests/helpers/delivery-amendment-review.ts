import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { draftAmendment, readAmendment } from "../../src/server/delivery/amendments";
import { submitAmendment, reviewAmendment } from "../../src/server/delivery/amendment-review";
import { assemblyProvider } from "./quote-assembly-fixture";
import { resourceFixture } from "./delivery-resource-fixture";

const status = (result: Promise<unknown>) =>
  result.then(
    () => 200,
    (e: unknown) => (e as { status: number }).status,
  );

export async function reviewBoundaries(
  p: Payload,
  db: pg.Client,
  y: Awaited<ReturnType<typeof resourceFixture>>,
  selfApproval: unknown,
) {
  await p.update({
    collection: "staff",
    id: y.f.admin.id,
    user: y.f.admin,
    data: { role: "manager", additionalRoles: [] },
  });
  const formerAdmin = await y.f.refresh(y.f.admin);
  const selfReplay = await status(reviewAmendment(p, formerAdmin, selfApproval));
  const z = await resourceFixture(p, db, "amendment", true);
  const { f, source, itemID, lineId } = z;
  const common = {
    protocol: "delivery-amendment-v1",
    ...source,
    previousFingerprint: source.contractFingerprint,
    expectedActorID: f.operator.id,
  };
  const original = { itemID, lineId, expectedItemRevision: 1, expectedDecisionRevision: 0 };
  const header = { ...common, action: "draft", reason: "PRIVATE test", operationKey: randomUUID() };
  const empty = await status(
    draftAmendment(p, f.actor, {
      ...header,
      mapping: [{ ...original, action: "remove" }],
      quote: { expiresAt: f.at(24) },
    }),
  );
  const line = structuredClone(z.body.quote.lines[0]);
  line.serviceWindow.startsAt = f.at(3);
  const provider = await assemblyProvider(f);
  await p.updateGlobal({
    slug: "public-company-settings",
    user: f.admin,
    data: { allowQuoteCollection: true },
  });
  line.adjustment = { unitMinor: 9000, reason: "PRIVATE adjustment", customerNote: "Discount" };
  line.paymentArrangement = {
    kind: "hua-collects-for-third-party",
    thirdPartyFeeNote: "External",
    depositNote: "None",
    collection: {
      beneficiary: {
        kind: "provider",
        id: provider.id,
        basisRef: "PRIVATE beneficiary",
        duty: "Payee",
      },
      reason: "PRIVATE collection",
      customerNote: "Collected for provider",
    },
  };
  const keep = {
    ...header,
    operationKey: randomUUID(),
    mapping: [
      { ...original, action: "keep" },
      { action: "add", clientLineKey: line.clientLineKey },
    ],
    quote: { ...z.body.quote, lines: [line] },
  };
  const signed = await draftAmendment(p, f.actor, keep);
  const inspect = await readAmendment(p, z.manager, source.caseID, signed.amendmentID);
  const ordinary = await readAmendment(p, f.actor, source.caseID, signed.amendmentID);
  assert.doesNotMatch(
    JSON.stringify(ordinary),
    /PRIVATE|basisRef|adjustmentReason|collectionReason|beneficiaryBasis/,
  );
  const { included, excluded } = keep.quote;
  const terms = "Changed full contract";
  const settings = await p.updateGlobal({
    slug: "quote-template-settings",
    user: f.admin,
    data: { templates: [{ category: "arrival", enabled: true, included, excluded, terms }] },
  });
  const inherited = await status(
    draftAmendment(p, f.actor, { ...keep, operationKey: randomUUID() }),
  );
  const differentSource = await status(
    draftAmendment(p, f.actor, {
      ...keep,
      operationKey: randomUUID(),
      quote: { ...keep.quote, termsSource: { kind: "manual", note: "Same text" } },
    }).then(async (v) => {
      const r = await readAmendment(p, f.actor, source.caseID, v.amendmentID);
      assert.deepEqual(r.terms.termsSource, keep.quote.termsSource);
      assert.equal(r.allAffected, false);
    }),
  );
  const changed = {
    ...keep,
    operationKey: randomUUID(),
    mapping: [{ ...original, action: "replace", clientLineKey: line.clientLineKey }],
    quote: {
      ...keep.quote,
      terms,
      termsSource: {
        kind: "template",
        templateKey: "arrival",
        sourceUpdatedAt: settings.updatedAt!,
      },
    },
  };
  const amended = await draftAmendment(p, f.actor, changed);
  await p.updateGlobal({ slug: "quote-template-settings", user: f.admin, data: { templates: [] } });
  await assert.rejects(draftAmendment(p, f.actor, { ...changed, operationKey: randomUUID() }), {
    status: 409,
  });
  const submit = (d: typeof signed) => ({
    ...common,
    action: "submit",
    operationKey: randomUUID(),
    expectedRevision: 1,
    amendmentID: d.amendmentID,
    fingerprint: d.fingerprint,
  });
  const submitted = submit(amended);
  const frozen = await status(submitAmendment(p, f.actor, submitted));
  assert.equal(frozen, 200);
  const pending = await readAmendment(p, z.manager, source.caseID, submitted.amendmentID);
  assert.deepEqual(pending.terms.termsSource, changed.quote.termsSource);
  assert.equal(pending.status, "pending");
  const promoted = await p.update({
    collection: "staff",
    id: f.operator.id,
    user: f.admin,
    data: { role: "manager" },
  });
  const author = await f.refresh(promoted);
  const cost = {
    ...keep,
    operationKey: randomUUID(),
    quote: {
      ...keep.quote,
      termsSource: { kind: "manual", note: "Explicit terms source" },
      lines: [{ ...line, costVersionID: null }],
    },
    mapping: changed.mapping,
  };
  await draftAmendment(p, author, cost);
  const demoted = await p.update({
    collection: "staff",
    id: f.operator.id,
    user: f.admin,
    data: { role: "operations", additionalRoles: [] },
  });
  const owner = await f.refresh(demoted);
  const costReplay = await status(draftAmendment(p, owner, cost));
  const rejection = {
    ...submitted,
    action: "review",
    expectedActorID: f.manager.id,
    operationKey: randomUUID(),
    expectedRevision: 2,
    decision: "rejected",
    reason: "Expired proposal",
    selfReview: false,
    confirmations: pending.review!.required,
  };
  await db.query("UPDATE service_cases SET revision=revision+1 WHERE id=$1", [source.caseID]);
  const staleReject = await status(reviewAmendment(p, z.manager, rejection));
  const current = await readAmendment(p, z.manager, source.caseID, submitted.amendmentID);
  assert.equal(current.status, "pending");
  assert.equal(current.caseRevision, source.expectedCaseRevision + 1);
  await assert.rejects(
    reviewAmendment(p, z.manager, {
      ...rejection,
      operationKey: randomUUID(),
      decision: "approved",
      expectedCaseRevision: current.caseRevision,
    }),
    { status: 409 },
  );
  const freshReject = await status(
    reviewAmendment(p, z.manager, {
      ...rejection,
      operationKey: randomUUID(),
      expectedCaseRevision: current.caseRevision,
    }),
  );
  assert.equal(
    (await readAmendment(p, z.manager, source.caseID, submitted.amendmentID)).status,
    "rejected",
  );
  const review = inspect.review!;
  assert.deepEqual(
    {
      empty,
      selfReplay,
      costReplay,
      inherited,
      differentSource,
      frozen,
      staleReject,
      freshReject,
    },
    {
      empty: 409,
      selfReplay: 403,
      costReplay: 403,
      inherited: 200,
      differentSource: 200,
      frozen: 200,
      staleReject: 409,
      freshReject: 200,
    },
  );
  assert.deepEqual(review.lines, [
    {
      lineId: inspect.lines[1].next!.lineId,
      costMinor: null,
      basis: Object.fromEntries(
        Object.keys(line.responsibility).map((k) => [k, "PRIVATE_PARTY_BASIS"]),
      ),
      adjustmentReason: "PRIVATE adjustment",
      collectionReason: "PRIVATE collection",
      beneficiaryBasis: "PRIVATE beneficiary",
    },
  ]);
  console.log(
    "PASS nonempty contract, current privileges on replay, signed templates, current rejection revision and private reviewer checklist",
  );
}
