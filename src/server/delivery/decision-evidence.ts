import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import {
  quoteV3Choice,
  quoteV3Digest,
  quoteV3Integer,
  quoteV3Literal,
  quoteV3Shape,
  quoteV3Text,
  quoteV3UUID,
  quoteV3Record,
} from "../../lib/quote-v3-contract";
import { resourceFail as fail, id } from "./resource-contract";
import type { DeliveryContext } from "./resource-transaction";
import { decisionSeal } from "./decision-transaction";
import { verifyGrant } from "./decision-grants";

const fields = {
  protocol: quoteV3Literal("delivery-decision-v1"),
  caseID: id,
  itemID: id,
  expectedCustomerID: id,
  operationKey: quoteV3UUID,
  expectedCaseRevision: quoteV3Integer(),
  expectedItemRevision: id,
  expectedDecisionRevision: quoteV3Integer(2147483646, 0),
  quoteID: id,
  quoteRevision: quoteV3Integer(),
  contractFingerprint: quoteV3Digest,
  lineId: quoteV3UUID,
  proposalDigest: quoteV3Digest,
  explicit: (v: unknown) => (v === true ? true : fail(400)),
};
const accept = quoteV3Shape({ ...fields, choice: quoteV3Literal("accept") });
const disputeAction = quoteV3Shape({
  ...fields,
  choice: quoteV3Choice(["dispute", "continue"] as const),
  reason: quoteV3Text(1000),
});
const cancel = quoteV3Shape({
  ...fields,
  choice: quoteV3Literal("cancel"),
  acceptCompleted: quoteV3Integer(600000, 0),
  cancelRemaining: quoteV3Integer(600000),
  reason: quoteV3Text(1000),
});
export function decisionInput(raw: unknown) {
  const { choice } = quoteV3Record(raw);
  if (choice === "accept") return accept(raw);
  return choice === "cancel" ? cancel(raw) : disputeAction(raw);
}
export type DecisionInput = ReturnType<typeof decisionInput>;
export type DecisionRecord = {
  cmd: DecisionInput;
  at: string;
  sessionID: number;
  accepted: number;
  cancelled: number;
  contact: string;
  summary: string;
};
export const decisionRows = sql`SELECT d.*,e.operation_key,e.signature,to_jsonb(g) authority
 FROM delivery_decisions d LEFT JOIN delivery_decision_events e ON e.decision_id=d.id
 LEFT JOIN delivery_decision_grants g ON g.id=d.grant_id`;
export function eventSignature(p: Payload, row: Record<string, unknown>) {
  return decisionSeal(p, "event", [
    row.id,
    row.item_id,
    row.batch_id,
    row.service_case_id,
    row.quote_id,
    row.line_id,
    row.customer_id,
    row.grant_id,
    row.revision,
    row.item_revision,
    row.choice,
    row.record,
    row.operation_key,
  ]);
}
export function verifiedDecision(p: Payload, row: Record<string, unknown>) {
  if (row.signature !== eventSignature(p, row)) return fail(503);
  const record = JSON.parse(String(row.record)) as DecisionRecord;
  const authority = verifyGrant(p, row.authority as Record<string, unknown>);
  if (
    authority.cmd.action !== "grant" ||
    record.at < authority.at ||
    record.at >= authority.cmd.validUntil
  )
    return fail(503);
  const { cmd } = record;
  return {
    record,
    kind: cmd.choice,
    revision: id(row.item_revision),
    sequence: id(row.revision),
    accepted: record.accepted,
    cancelled: record.cancelled,
    contact: record.contact,
    reason: "reason" in cmd ? cmd.reason : undefined,
  };
}
export async function decisionBlocksExecution(ctx: DeliveryContext, itemID: number) {
  const row = (
    await ctx.query(sql`${decisionRows} WHERE d.item_id=${itemID} ORDER BY d.revision DESC LIMIT 1`)
  ).rows[0];
  return !!row && verifiedDecision(ctx.p, row).kind !== "continue";
}
export async function nativeDecisions(ctx: DeliveryContext, caseID: number) {
  const { rows } = await ctx.query(
    sql`${decisionRows} WHERE d.service_case_id=${caseID} ORDER BY d.item_id,d.revision`,
  );
  const map = new Map<number, ReturnType<typeof verifiedDecision>>();
  for (const row of rows) {
    const itemID = id(row.item_id);
    const prior = map.get(itemID);
    const next = verifiedDecision(ctx.p, row);
    if (
      next.sequence !== (prior?.sequence ?? 0) + 1 ||
      (prior && prior.kind !== "dispute" && prior.kind !== "continue") ||
      (next.kind === "continue" && prior?.kind !== "dispute") ||
      (prior?.kind === "dispute" && (next.revision !== prior.revision || next.kind === "dispute"))
    )
      return fail(503);
    map.set(itemID, next);
  }
  return map;
}
