import { sql } from "@payloadcms/db-postgres";
import { isDeepStrictEqual as same } from "node:util";
import { digestOutflow } from "../../lib/finance/digest";
import type { OutflowCommand } from "../../lib/finance/types";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { requireBoundGrant } from "./grants";
import type { OutflowScope } from "./outflow-access";
import { signedOutflows } from "./outflow-history";
import { appendOutflow } from "./outflow-journal";
import { project } from "./settlement-position";
import { fail } from "./receipts";

export type DisputeCommand = Extract<
  OutflowCommand,
  { action: "dispute-payable" | "resolve-dispute" }
>;

export async function reviewPayable(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: DisputeCommand,
) {
  if (scope.payee.kind !== "company") return fail(403);
  const { caseID, objectID } = cmd;
  const rows = await signedOutflows(ctx, caseID);
  const { rows: ids } = await ctx.query(
    sql`SELECT payable_id FROM finance_payables WHERE event_id=${objectID} AND case_id=${caseID}`,
  );
  const id = Number(ids[0]?.payable_id) || fail(404);
  const { source, disputes, removed } = project(rows, id, new Date().toISOString());
  const { cmd: p, latest, approval } = source;
  if (!approval || source.proposal.objectID !== objectID) return fail(409);
  const fact = decisionSeal(ctx.p, "payable-dispute-v1", [id, digestOutflow(cmd)]);
  if (cmd.action === "dispute-payable") {
    if (
      !same(p.basis, cmd.basis) ||
      p.basisDigest !== cmd.basisDigest ||
      p.dueAt !== cmd.dueAt ||
      p.contractVersion !== cmd.contractVersion ||
      p.currency !== cmd.currency ||
      p.amountMinor !== cmd.amountMinor ||
      [...disputes.values(), ...removed].some((s) => s.from < cmd.toMinor && cmd.fromMinor < s.to)
    )
      return fail(409);
    return appendOutflow(ctx, scope, cmd, latest, fact, {}, async () => {});
  }
  const { disputeID, disputeRevision, evidence: e } = cmd;
  const opened = source.chain.find((r) => r.event === disputeID);
  const span = disputes.get(disputeID);
  if (
    !span ||
    opened?.cmd.action !== "dispute-payable" ||
    opened.receipt.revision !== disputeRevision
  )
    return fail(409);
  await requireBoundGrant(
    ctx,
    opened.cmd.expectedActorID,
    { ...scope, capability: "dispute-payable" },
    scope.actorID,
  );
  // Private case evidence determines the disposition, never an operator's free text.
  const proof =
    await ctx.query(sql`SELECT settlement FROM finance_payment_evidence WHERE case_id=${caseID}
 AND customer_id IS NULL AND reference=${e.reference} AND content_digest=${e.contentDigest} AND source=${e.source}`);
  const evidence = proof.rows[0]?.settlement as Record<string, unknown> | undefined;
  const decision = evidence?.decision;
  if (
    (decision !== "release" && decision !== "reduce") ||
    !same(evidence, {
      kind: "payable-review",
      payableID: id,
      disputeID,
      disputeRevision,
      decision,
      fromMinor: span.from,
      toMinor: span.to,
      currency: p.currency,
      beneficiaryRef: p.beneficiaryRef,
    })
  )
    return fail(409);
  // Collection principal and partner accruals change through their own signed sources.
  if (decision === "reduce" && p.basis.kind !== "service") return fail(409);
  return appendOutflow(ctx, scope, cmd, latest, fact, {}, async (event) => {
    if (decision === "reduce")
      await ctx.query(sql`INSERT INTO finance_payable_adjustments(event_id,case_id,payable_id,beneficiary,currency,amount_minor,direction,trigger_event,rule_version)
 VALUES(${event},${caseID},${id},${p.beneficiaryRef},${p.currency},${span.to - span.from},'decrease',${disputeID},${p.contractVersion})`);
  });
}
