import { sql } from "@payloadcms/db-postgres";
import type { OutflowCommand } from "../../lib/finance/types";
import { readQuoteV3Stored } from "../business/quote-v3-storage";
import { decisionStatus } from "../delivery/case-progress";
import { nativeDecisions } from "../delivery/decision-evidence";
import { decisionSeal } from "../delivery/decision-transaction";
import { effectiveContract } from "../delivery/effective-contract";
import { workHistory } from "../delivery/execution";
import { latest } from "../delivery/resources";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { validateQuoteV3Reference } from "../../lib/quote-v3-protocol";
import { allocationSource } from "./allocation-source";
import { service } from "./grants";
import { financePersonID } from "./identity";
import { signedOutflows } from "./outflow-history";
import { fail } from "./receipts";

export type Evidence = Extract<OutflowCommand, { action: "record-service-evidence" }>;
type Reason = "contract" | "acceptance" | "assignment" | "dispute" | "ineligible" | "changed";
function missing(...reasons: Reason[]) {
  return { status: "missing" as const, reasons };
}

async function origin(ctx: DeliveryContext, itemID: number) {
  const { rows } = await ctx.query(
    sql`SELECT service_case_id FROM delivery_items WHERE id=${itemID}`,
  );
  const caseID = Number(rows[0]?.service_case_id) || fail(404);
  const source = (await allocationSource(ctx, caseID)) ?? fail(409);
  const quote = await readQuoteV3Stored(ctx.p, ctx.req, source.plan.quoteID);
  const contract = await effectiveContract(ctx, quote);
  const line = contract.lines.get(itemID) ?? fail(404);
  const lineID = line.lineId;
  const version =
    source.versions.find((v) => v.plan.lines.some((l) => l.lineId === lineID)) ?? fail(409);
  const term = version.plan.lines.find((l) => l.lineId === lineID) ?? fail(409);
  const ref =
    contract.references.get(lineID) ??
    validateQuoteV3Reference(
      (
        await ctx.query(
          sql`SELECT definition FROM service_quote_catalog_links WHERE quote_id=${quote.id} AND line_id=${lineID}`,
        )
      ).rows[0]?.definition,
    );
  const work = await workHistory(ctx, itemID, line);
  const history = await latest(ctx, itemID);
  const decision = (await nativeDecisions(ctx, caseID)).get(itemID);
  const archived = contract.archived.get(itemID);
  const revision = history?.revision ?? 1;
  const status = decisionStatus({
    ...work,
    revision,
    status: history?.phase ?? "pending",
    decision: archived ?? decision,
  });
  const blocked =
    contract.paused.has(itemID) || decision?.kind === "dispute" || status === "disputed";
  const supplier =
    ref.subjectType === "provider" &&
    line.fulfillment === "supplier" &&
    term.purpose === "service" &&
    term.payee.kind === "company" &&
    line.paymentArrangement.kind !== "pay-third-party";
  return {
    caseID,
    source,
    lineID,
    revision,
    ref,
    work,
    blocked,
    supplier,
    version,
  };
}

// Quantities use a half-open interval over the item's signed reports. The latest
// assignment alone cannot identify who performed an earlier part of the work.
async function assigned(
  ctx: DeliveryContext,
  itemID: number,
  o: Awaited<ReturnType<typeof origin>>,
  { proof, itemRevision }: Evidence,
) {
  const { rows } =
    await ctx.query(sql`SELECT a.revision,a.reservation_id,a.capability_id,a.details->>'executor' AS executor,
 a.details->>'source' AS source FROM delivery_arrangements a JOIN delivery_resource_events e ON e.arrangement_id=a.id
 WHERE a.item_id=${itemID} AND e.action='work' ORDER BY a.revision`);
  if (rows.length !== o.work.reports.length) return fail(503);
  let offset = 0;
  for (const [i, report] of o.work.reports.entries()) {
    const start = offset;
    offset += report.amount;
    if (start >= proof.to || offset <= proof.from) continue;
    const row = rows[i];
    if (
      typeof row.revision !== "number" ||
      row.revision > itemRevision ||
      row.reservation_id !== proof.assignmentID ||
      row.capability_id !== o.ref.capabilityID ||
      row.executor !== proof.executor ||
      row.source !== "written-provider" ||
      report.performedAt > proof.acceptedAt
    )
      return false;
  }
  return proof.from < proof.to && proof.to <= offset;
}

export async function verifyService(
  ctx: DeliveryContext,
  itemID: number,
  cmd: Evidence,
  known?: Awaited<ReturnType<typeof origin>>,
) {
  const o = known ?? (await origin(ctx, itemID));
  const { caseID, itemKey, itemRevision, segmentKey, previousDigest, proof: s } = cmd;
  // Only a separately attested, private source can supply prices and acceptance.
  if (
    cmd.attestation !==
    decisionSeal(ctx.p, "service-acceptance-v1", [
      caseID,
      itemKey,
      itemRevision,
      segmentKey,
      previousDigest,
      s,
    ])
  )
    return fail(403);
  if (
    o.caseID !== caseID ||
    itemKey !== o.lineID ||
    (known ? itemRevision > o.revision : itemRevision !== o.revision) ||
    !o.supplier ||
    o.ref.subjectID !== s.providerID ||
    s.currency !== o.source.plan.currency ||
    s.validFrom > o.version.signedAt ||
    s.validUntil <= o.version.signedAt ||
    s.acceptedAt > o.source.now ||
    s.dueAt < s.acceptedAt ||
    (s.unit === "hour" ? "minute" : "action") !== o.work.unit ||
    !(await assigned(ctx, itemID, o, cmd))
  )
    return fail(409);
  const { team } = await service(ctx, caseID);
  const reviewer = await ctx.query(
    sql`SELECT 1 FROM staff WHERE id=${s.reviewerID} AND team_id=${team} AND active`,
  );
  if (
    !reviewer.rows.length ||
    (await financePersonID(ctx, s.reviewerID)) === (await financePersonID(ctx, cmd.expectedActorID))
  )
    return fail(403);
  const scale = s.unit === "hour" ? 60n : 1n;
  const total = BigInt(s.to - s.from) * BigInt(s.unitMinor);
  if (total % scale !== 0n || total / scale > 1000000000n) return fail(409);
  return Number(total / scale);
}

export async function serviceBasis(ctx: DeliveryContext, itemID: number, segmentKey: string) {
  const o = await origin(ctx, itemID);
  if (!o.work.done) return missing("assignment");
  if (!o.supplier) return missing("ineligible");
  if (o.blocked) return missing("dispute");
  const rows = await signedOutflows(ctx, o.caseID);
  const latestEvidence = new Map<string, { cmd: Evidence; input: string }>();
  for (const { cmd, input } of rows) {
    if (cmd.action === "record-service-evidence")
      latestEvidence.set(cmd.segmentKey, { cmd, input });
  }
  const record = latestEvidence.get(segmentKey);
  if (!record) return missing("contract", "acceptance");
  const cmd = record.cmd;
  if (cmd.itemKey !== o.lineID || cmd.itemRevision > o.revision) return missing("changed");
  const s = cmd.proof;
  // A fresh segment identifier cannot bypass an unresolved overlapping dispute.
  for (const { cmd: other } of latestEvidence.values()) {
    const p = other.proof;
    if (other.itemKey === cmd.itemKey && p.dispute === "open" && p.from < s.to && s.from < p.to)
      return missing("dispute");
  }
  const amountMinor = await verifyService(ctx, itemID, cmd, o);
  // The signed record pins the covered reports at their original revision.
  // Later decisions gate approval above but do not rewrite an accepted interval.
  const basisDigest = decisionSeal(ctx.p, "service-basis-v1", [
    record.input,
    o.version.digest,
    amountMinor,
  ]);
  const acceptanceDigest = decisionSeal(ctx.p, "service-acceptance-reference-v1", [
    s.acceptanceRef,
  ]);
  return {
    status: "verified" as const,
    evidence: cmd,
    fields: {
      beneficiaryRef: s.beneficiaryRef,
      contractVersion: s.contractVersion,
      basisDigest,
      amountMinor,
      currency: s.currency,
      dueAt: s.dueAt,
      basis: {
        kind: "service" as const,
        segmentKey,
        itemKey: o.lineID,
        itemRevision: cmd.itemRevision,
        acceptanceDigest,
      },
    },
  };
}
