import { commissionPayable } from "./commission-payable";
import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { digestOutflow } from "../../lib/finance/digest";
import { parseOutflow, parseOutflowReceipt } from "../../lib/finance/outflow-protocol";
import type { OutflowCommand } from "../../lib/finance/types";
import { decisionSeal } from "../delivery/decision-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { FinancePrincipal } from "./commands";
import { requireBoundGrant } from "./grants";
import { financePersonID } from "./identity";
import { authorizeOutflow, type OutflowScope } from "./outflow-access";
import { signedOutflows } from "./outflow-history";
import { appendOutflow } from "./outflow-journal";
import { paymentActor } from "./payment-scope";
import { fail } from "./receipts";
import { type Evidence, serviceBasis, verifyService } from "./service-evidence";
import { withTermReceipt } from "./term-receipts";
import { existingOutflow, prepareFinanceWrite, protectedFinance } from "./transaction";
import { startAttempt, resolveAttempt, type AttemptCommand } from "./outflow-attempts";
import { remittanceReturn, type ReturnCommand } from "./remittance-returns";
import { approveSettlement } from "./settlements";
import { reviewPayable, type DisputeCommand } from "./payable-disputes";
import { remittancePayable, type RemittanceCommand } from "./remittances";

type Payable = Extract<OutflowCommand, { action: "propose-payable" | "approve-payable" }>;
function parse(
  raw: unknown,
): Payable | DisputeCommand | Evidence | RemittanceCommand | AttemptCommand | ReturnCommand {
  try {
    const cmd = parseOutflow(raw);
    if (
      cmd.action === "record-service-evidence" ||
      cmd.action === "dispute-payable" ||
      cmd.action === "resolve-dispute" ||
      cmd.action === "propose-settlement" ||
      cmd.action === "approve-settlement" ||
      ("hold" in cmd && cmd.hold.kind === "settlement") ||
      cmd.action === "record-remittance-return" ||
      cmd.action === "verify-remittance-return" ||
      ((cmd.action === "propose-payable" || cmd.action === "approve-payable") &&
        (cmd.basis.kind === "service" ||
          cmd.basis.kind === "remittance" ||
          cmd.basis.kind === "commission"))
    )
      return cmd;
  } catch {
    return fail(400);
  }
  return fail(403);
}
async function item(ctx: DeliveryContext, caseID: number, line: string) {
  const { rows } = await ctx.query(
    sql`SELECT id FROM delivery_items WHERE service_case_id=${caseID} AND line_id=${line}`,
  );
  return Number(rows[0]?.id) || fail(404);
}

async function recordEvidence(ctx: DeliveryContext, scope: OutflowScope, cmd: Evidence) {
  const { caseID, segmentKey, itemKey, previousDigest, proof: s } = cmd;
  const id = await item(ctx, caseID, itemKey);
  await verifyService(ctx, id, cmd);
  const history = await signedOutflows(ctx, caseID);
  const last = history.findLast(
    (r) => r.cmd.action === "record-service-evidence" && r.cmd.segmentKey === segmentKey,
  );
  if (
    (last?.input ?? null) !== previousDigest ||
    (last?.cmd.action === "record-service-evidence" && last.cmd.itemKey !== itemKey)
  )
    return fail(409);
  if (last?.cmd.action === "record-service-evidence" && last.cmd.proof.dispute === "open") {
    const old = last.cmd.proof;
    if (s.from !== old.from || s.to !== old.to || s.disputeRef !== old.disputeRef) return fail(409);
  }
  const locked =
    await ctx.query(sql`SELECT 1 FROM finance_service_segments WHERE segment_key=${segmentKey}
 UNION ALL SELECT 1 FROM finance_outflows WHERE action='record-service-evidence'
 AND command->>'segmentKey'=${segmentKey} AND case_id<>${caseID} LIMIT 1`);
  if (locked.rows.length) return fail(409);
  // An agreement and price version can be referenced again by another order,
  // but cannot be redefined by changing the segment ID or the attested amount.
  const {
    agreementRef,
    contractVersion,
    priceVersion,
    providerID,
    beneficiaryRef,
    unit,
    unitMinor,
    currency,
    validFrom,
    validUntil,
  } = s;
  const price = JSON.stringify({
    agreementRef,
    contractVersion,
    priceVersion,
    providerID,
    beneficiaryRef,
    unit,
    unitMinor,
    currency,
    validFrom,
    validUntil,
  });
  const conflict =
    await ctx.query(sql`SELECT 1 FROM finance_outflows WHERE action='record-service-evidence'
 AND command->'proof'->>'agreementRef'=${agreementRef}
 AND command->'proof'->>'contractVersion'=${String(contractVersion)}
 AND command->'proof'->>'priceVersion'=${String(priceVersion)}
 AND NOT (command->'proof' @> ${price}::jsonb) LIMIT 1`);
  if (conflict.rows.length) return fail(409);
  const fact = decisionSeal(ctx.p, "service-record-v1", [digestOutflow(cmd), id, s.acceptanceRef]);
  return appendOutflow(ctx, scope, cmd, undefined, fact, {}, async () => {});
}

export async function proposePayable(ctx: DeliveryContext, scope: OutflowScope, cmd: Payable) {
  const {
    basis: b,
    caseID,
    amountMinor,
    currency,
    beneficiaryRef,
    contractVersion,
    dueAt,
    basisDigest,
  } = cmd;
  if (b.kind === "commission") return commissionPayable(ctx, scope, cmd);
  if (b.kind === "remittance") return remittancePayable(ctx, scope, cmd);
  if (b.kind !== "service" || scope.payee.kind !== "company") return fail(403);
  const id = await item(ctx, caseID, b.itemKey);
  const live = await serviceBasis(ctx, id, b.segmentKey);
  if (
    live.status !== "verified" ||
    !same(live.fields, {
      basis: b,
      basisDigest,
      beneficiaryRef,
      contractVersion,
      dueAt,
      amountMinor,
      currency,
    })
  )
    return fail(409);
  const { evidence } = live;
  const s = evidence.proof;
  const grant = { caseID, teamID: scope.teamID, payee: scope.payee };
  await requireBoundGrant(
    ctx,
    evidence.expectedActorID,
    { ...grant, capability: "record-service-evidence" },
    scope.actorID,
  );
  if ((await financePersonID(ctx, s.reviewerID)) === (await financePersonID(ctx, scope.actorID)))
    return fail(403);
  const history = await signedOutflows(ctx, caseID);
  const fact = decisionSeal(ctx.p, "service-payable-v1", [
    digestOutflow(cmd),
    digestOutflow(evidence),
    id,
  ]);
  if (cmd.action === "approve-payable") {
    const proposal = history.findLast((r) => r.objectID === cmd.objectID);
    const prior = proposal?.cmd;
    if (
      !proposal ||
      prior?.action !== "propose-payable" ||
      proposal.input !== cmd.proposalDigest ||
      prior.basisDigest !== basisDigest ||
      prior.contractVersion !== contractVersion ||
      prior.currency !== currency ||
      prior.amountMinor !== amountMinor ||
      prior.dueAt !== dueAt ||
      !same(prior.basis, b)
    )
      return fail(409);
    await requireBoundGrant(
      ctx,
      prior.expectedActorID,
      { ...grant, capability: "propose-payable" },
      scope.actorID,
    );
    return appendOutflow(ctx, scope, cmd, proposal, fact, {}, async () => {});
  }
  // The common finance writer lock also serializes proposals when there is
  // no existing segment to lock. Test the actual interval, not its caller UUID.
  for (const { cmd: prior } of history) {
    if (
      prior.action !== "propose-payable" ||
      prior.basis.kind !== "service" ||
      prior.basis.itemKey !== b.itemKey
    )
      continue;
    const key = prior.basis.segmentKey;
    const source = history.findLast(
      (r) => r.cmd.action === "record-service-evidence" && r.cmd.segmentKey === key,
    )?.cmd;
    if (source?.action !== "record-service-evidence") return fail(503);
    const old = source.proof;
    if (old.from < s.to && s.from < old.to) return fail(409);
  }
  const duplicate = await ctx.query(
    sql`SELECT 1 FROM finance_service_segments WHERE acceptance_digest=${b.acceptanceDigest} OR segment_key=${b.segmentKey}`,
  );
  if (duplicate.rows.length) return fail(409);
  return appendOutflow(ctx, scope, cmd, undefined, fact, {}, async (event) => {
    await ctx.query(sql`INSERT INTO finance_service_segments(event_id,case_id,segment_key,item_id,beneficiary,contract_version,quantity,acceptance_digest)
 VALUES(${event},${caseID},${b.segmentKey},${id},${beneficiaryRef},${contractVersion},${s.to - s.from},${b.acceptanceDigest})`);
    await ctx.query(sql`INSERT INTO finance_payables(event_id,case_id,source_key,beneficiary,contract_version,kind,segment_key,due_at,currency,amount_minor)
 VALUES(${event},${caseID},${s.agreementRef},${beneficiaryRef},${contractVersion},'service',${b.segmentKey},${dueAt}::timestamptz,${currency},${amountMinor})`);
  });
}

export async function payableCommand(p: Payload, principal: FinancePrincipal, raw: unknown) {
  const cmd = parse(raw);
  const read = async (ctx: DeliveryContext) => {
    const actor = await paymentActor(ctx, principal);
    const { rows } = await ctx.query(sql`SELECT action,input_digest FROM finance_events
 WHERE actor_kind=${principal.kind} AND actor_id=${actor} AND operation_key=${cmd.operationKey}`);
    if (!rows.length) return null;
    if (rows[0].action !== cmd.action) return fail(409);
    const result = await existingOutflow(ctx, principal, cmd.operationKey);
    if (!("objectID" in result)) return fail(503);
    if (rows[0].input_digest !== digestOutflow(cmd)) return fail(409);
    return parseOutflowReceipt(result);
  };
  return protectedFinance(() =>
    withTermReceipt(p, read, async (ctx) => {
      await prepareFinanceWrite(ctx);
      const scope = await authorizeOutflow(ctx, principal, cmd);
      const result =
        cmd.action === "record-service-evidence"
          ? await recordEvidence(ctx, scope, cmd)
          : cmd.action === "dispute-payable" || cmd.action === "resolve-dispute"
            ? await reviewPayable(ctx, scope, cmd)
            : "basis" in cmd
              ? await proposePayable(ctx, scope, cmd)
              : cmd.action === "start-outflow"
                ? await startAttempt(ctx, scope, cmd)
                : "attemptKey" in cmd
                  ? await resolveAttempt(ctx, scope, cmd)
                  : "originalEventID" in cmd
                    ? await remittanceReturn(ctx, scope, cmd)
                    : await approveSettlement(ctx, scope, cmd);
      if (!same(await read(ctx), result)) return fail(503);
      return result;
    }),
  );
}
