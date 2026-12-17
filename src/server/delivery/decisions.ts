import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { relationID } from "../../cms/access";
import { validateQuoteV3Stored } from "../../lib/quote-v3-contract";
import { currentQuoteV3Customer, type QuoteV3CustomerPrincipal } from "../customer/quote-v3-auth";
import { accessTrack, hasBusinessCapability } from "../customer/access-read";
import { customerOwnsInquiry } from "../customer/service";
import { deliveryContext } from "./resource-transaction";
import { resourceFail as fail, id, parse } from "./resource-contract";
import { readDeliveryTransaction } from "./transaction";
import { effectiveContract } from "./effective-contract";
import { deliveryEvidence } from "./pending-evidence";
import { workHistory } from "./execution";
import { activeDeliveryStage, latest, customerArrangementStatus } from "./resources";
import { decisionStatus, closure, deliveryStage } from "./case-progress";
import { decisionSeal, decisionWrite } from "./decision-transaction";
import {
  decisionInput,
  decisionRows,
  eventSignature,
  nativeDecisions,
  verifiedDecision,
  type DecisionInput,
  type DecisionRecord,
} from "./decision-evidence";
import { currentDecisionGrant } from "./decision-grants";
import { dbTime } from "./capacity";

export async function authorizeDeliveryCustomer(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  req: PayloadRequest,
  caseID: number,
  readOnly: boolean,
) {
  const ctx = await deliveryContext(p, req, readOnly);
  const customer = await currentQuoteV3Customer(p, principal, req);
  const c = await p.findByID({
    collection: "service-cases",
    id: id(caseID),
    depth: 0,
    disableErrors: true,
    req,
  });
  if (!c) return fail(404);
  const track = await accessTrack(p, customer.id, req);
  if (track === "legacy") await customerOwnsInquiry(p, customer, relationID(c.inquiry), req);
  else if (
    !(await hasBusinessCapability(
      p,
      customer.id,
      { kind: "service-case", id: caseID },
      "view",
      req,
    ))
  )
    return fail(404);
  return { ...ctx, customer, caseID };
}
type Context = Awaited<ReturnType<typeof authorizeDeliveryCustomer>>;
export async function offers(ctx: Context) {
  const { caseID, p, req, query, customer } = ctx;
  const c = await p.findByID({ collection: "service-cases", id: caseID, depth: 0, req });
  const evidence = await deliveryEvidence(p, req, [c]);
  if (evidence.unverifiable.has(caseID)) return fail(503);
  const origin = evidence.sources.get(caseID);
  if (!origin?.existing || origin.quote.reviewStatus !== "approved") return fail(409);
  const q = validateQuoteV3Stored(origin.quote);
  const contract = await effectiveContract(ctx, q);
  const grantID = await currentDecisionGrant(ctx, { caseID, customerID: customer.id });
  const closed = await closure(ctx, caseID);
  let started = false;
  const canDecide = !!grantID && !closed && activeDeliveryStage(c.stage);
  const decisions = await nativeDecisions(ctx, caseID);
  const rows = (
    await query(
      sql`SELECT id,line_id FROM delivery_items WHERE service_case_id=${caseID} ORDER BY id ${ctx.readOnly ? sql`` : sql`FOR UPDATE`}`,
    )
  ).rows;
  const items = [];
  for (const row of rows) {
    const line = contract.lines.get(id(row.id));
    if (!line) return fail(503);
    const itemID = id(row.id);
    const h = await latest(ctx, itemID);
    const revision = h?.revision ?? 1;
    const raw = h?.phase ?? "pending";
    const phase = raw === "released" ? "pending" : raw;
    const decision = decisions.get(itemID);
    const archived = contract.archived.get(itemID);
    const paused = contract.paused.has(itemID);
    const target = {
      caseID,
      itemID,
      expectedCustomerID: customer.id,
      expectedCaseRevision: c.revision,
      expectedItemRevision: revision,
      expectedDecisionRevision: decision?.sequence ?? 0,
      quoteID: q.id,
      quoteRevision: q.revision,
      contractFingerprint: q.contractFingerprint,
      lineId: line.lineId,
    };
    const effective = await customerArrangementStatus(
      ctx,
      target,
      h,
      line,
      contract.references.get(line.lineId),
    );
    const { reports, unit, total, done, remaining, startedAt } = await workHistory(
      ctx,
      itemID,
      line,
    );
    if (startedAt) started = true;
    const status = paused
      ? "paused"
      : decisionStatus({
          revision,
          status: effective,
          total,
          done,
          remaining,
          decision: archived ?? decision,
        });
    const options: DecisionInput["choice"][] = [];
    // Only a recorded pause or release frees capacity. A derived pause is display-only.
    const disputed = decision?.kind === "dispute";
    if (
      canDecide &&
      !archived &&
      !paused &&
      (!decision || disputed || decision.kind === "continue")
    ) {
      if (phase === "delivered") options.push("accept");
      if (phase === "pending" || phase === "paused") options.push("cancel");
      if (disputed && phase === "paused") options.push("continue");
      if (!disputed && done > 0 && (phase === "delivered" || phase === "paused"))
        options.push("dispute");
    }
    const aftercare = line.responsibilitySnapshot.aftercare;
    const display = {
      label: line.label,
      status,
      unit,
      total,
      done,
      remaining,
      reports,
      options,
      aftercare: { name: aftercare.name, duty: aftercare.duty },
    };
    const proposalDigest = decisionSeal(p, "offer", [
      customer.customerSessionID,
      grantID,
      target,
      display,
    ]);
    items.push({ ...display, target: { ...target, proposalDigest } });
  }
  return {
    contract,
    stage: deliveryStage(c.stage, closed, started, items).stage,
    batchID: origin.existing.batchID,
    grantID,
    view: { caseID, canDecide, items },
  };
}
export function readCustomerDelivery(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  caseID: number,
) {
  return readDeliveryTransaction(
    p,
    async (req) =>
      (await offers(await authorizeDeliveryCustomer(p, principal, req, caseID, true))).view,
  );
}
export async function decideDelivery(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  raw: unknown,
) {
  const cmd = parse(decisionInput, raw);
  const authenticate = async (req: PayloadRequest, readOnly: boolean) => {
    const ctx = await authorizeDeliveryCustomer(p, principal, req, cmd.caseID, readOnly);
    if (ctx.customer.id !== cmd.expectedCustomerID) return fail(403);
    return ctx;
  };
  const receipt = async (ctx: Context) => {
    const row = (
      await ctx.query(
        sql`${decisionRows} WHERE e.customer_id=${ctx.customer.id} AND e.operation_key=${cmd.operationKey}`,
      )
    ).rows[0];
    if (!row) return null;
    const d = verifiedDecision(p, row);
    if (JSON.stringify(d.record.cmd) !== JSON.stringify(cmd)) return fail();
    return {
      caseID: cmd.caseID,
      itemID: cmd.itemID,
      revision: d.sequence,
      status: { accept: "accepted", dispute: "disputed", cancel: "cancelled", continue: "paused" }[
        cmd.choice
      ],
    };
  };
  return decisionWrite(p, authenticate, receipt, async (ctx) => {
    const { query, customer } = ctx;
    await query(sql`SELECT id FROM service_cases WHERE id=${cmd.caseID} FOR UPDATE`);
    const { view, batchID, grantID } = await offers(ctx);
    if (!grantID) return fail(403);
    const item = view.items.find((i) => i.target.itemID === cmd.itemID);
    if (!item) return fail(404);
    if (
      !item.options.includes(cmd.choice) ||
      (cmd.choice === "cancel" &&
        (cmd.acceptCompleted !== item.done || cmd.cancelRemaining !== item.remaining)) ||
      Object.entries(item.target).some(([key, value]) => Reflect.get(cmd, key) !== value)
    )
      return fail();
    await currentQuoteV3Customer(p, principal, ctx.req);
    const at = await dbTime(ctx);
    if (
      (await currentDecisionGrant(ctx, { caseID: cmd.caseID, customerID: customer.id })) !== grantID
    )
      return fail(403);
    const record: DecisionRecord = {
      cmd,
      at,
      sessionID: id(customer.customerSessionID),
      accepted: cmd.choice === "accept" || cmd.choice === "cancel" ? item.done : 0,
      cancelled: cmd.choice === "cancel" ? item.remaining : 0,
      contact: item.aftercare.name,
      summary: item.label,
    };
    const row = (
      await query(sql`INSERT INTO delivery_decisions
   (item_id,batch_id,service_case_id,quote_id,line_id,customer_id,grant_id,revision,item_revision,choice,record)
   VALUES(${cmd.itemID},${batchID},${cmd.caseID},${cmd.quoteID},${cmd.lineId},${customer.id},${grantID},
    ${cmd.expectedDecisionRevision + 1},${cmd.expectedItemRevision},${cmd.choice},${JSON.stringify(record)}) RETURNING *`)
    ).rows[0];
    const signature = eventSignature(p, { ...row, operation_key: cmd.operationKey });
    await query(sql`INSERT INTO delivery_decision_events(decision_id,customer_id,operation_key,signature)
   VALUES(${row.id},${customer.id},${cmd.operationKey},${signature})`);
  });
}
