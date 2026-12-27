import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { OutflowCommand, OutflowReceipt } from "../../lib/finance/types";
import type { Part } from "../../lib/finance/coverage";
import { digestOutflow, digestOutflowReceipt } from "../../lib/finance/digest";
import { parseOutflow, parseOutflowReceipt } from "../../lib/finance/outflow-protocol";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { fail } from "./receipts";

// Immutable projection. Use the same PG15 JSONB text for signing and reading.
// No mutable balance, later outcome or session-dependent timestamp enters this seal.
export async function outflowFacts(ctx: DeliveryContext, event: number) {
  const { rows } = await ctx.query(sql`SELECT (jsonb_build_object(
 'header',to_jsonb(o),'refund',to_jsonb(r),'attempt',to_jsonb(a),'transaction',to_jsonb(t),
 'evidence',to_jsonb(e),'settlement',to_jsonb(s),
 'refunds',(SELECT jsonb_agg(jsonb_build_object('part',to_jsonb(p),'source',to_jsonb(f),'right',to_jsonb(b)) ORDER BY p.source_key)
 FROM finance_refund_parts p LEFT JOIN finance_outflow_sources f USING(source_key)
 LEFT JOIN finance_refund_rights b ON b.right_key=p.right_key WHERE p.event_id=o.event_id),
 'allocations',(SELECT jsonb_agg(jsonb_build_object('part',to_jsonb(p),'payable',to_jsonb(y)-'due_at','source',to_jsonb(f)) ORDER BY p.payable_id)
 FROM finance_settlement_allocations p LEFT JOIN finance_payables y USING(payable_id)
 LEFT JOIN finance_outflow_sources f ON f.source_key=y.collection_key WHERE p.event_id=o.event_id)
 ) || coalesce((SELECT jsonb_build_object('commission',to_jsonb(py)-'due_at','due',extract(epoch FROM py.due_at))
 FROM finance_payables py WHERE py.event_id=o.event_id AND py.kind='commission' AND o.command->'basis' ? 'agreement'),'{}'::jsonb)
 || coalesce((SELECT jsonb_build_object('changes',jsonb_agg(to_jsonb(d) ORDER BY d.payable_id,d.trigger_event))
 FROM finance_payable_adjustments d WHERE d.event_id=o.event_id HAVING count(*)>0),'{}'::jsonb)
 || coalesce((SELECT jsonb_build_object('remittance',to_jsonb(py)-'due_at',
 'due',extract(epoch FROM py.due_at),'collection',to_jsonb(src)) FROM finance_payables py
 JOIN finance_outflow_sources src ON src.source_key=py.collection_key
 WHERE py.event_id=o.event_id AND o.command->'basis' ? 'agreement'),'{}'::jsonb)
 || coalesce((SELECT jsonb_build_object('service',to_jsonb(sg),'payable',to_jsonb(py)-'due_at',
 'due',extract(epoch FROM py.due_at)) FROM finance_service_segments sg
 JOIN finance_payables py ON py.event_id=sg.event_id AND py.segment_key=sg.segment_key
 WHERE sg.event_id=o.event_id),'{}'::jsonb)
 || coalesce((SELECT jsonb_build_object('pending',jsonb_agg(to_jsonb(p) ORDER BY p.purpose,p.source_key,p.rule_version))
    FROM finance_outflow_pending p WHERE p.event_id=o.event_id HAVING count(*)>0),'{}'::jsonb))::text AS body FROM finance_outflows o
 LEFT JOIN finance_refunds r ON r.event_id=o.event_id
 LEFT JOIN finance_settlements s ON s.event_id=o.event_id
 LEFT JOIN finance_outflow_attempts a ON a.event_id=o.event_id
 LEFT JOIN finance_outflow_transactions t ON t.event_id=o.event_id
 LEFT JOIN finance_payment_evidence e ON e.case_id=o.case_id
 AND e.reference=coalesce(t.evidence,(o.command->'evidence'->>'reference')::uuid)
 WHERE o.event_id=${event}`);
  if (rows.length !== 1 || typeof rows[0].body !== "string") return fail(503);
  return rows[0].body;
}

type Source = {
  root_id: number;
  source_key: string;
  detail_id: string | null;
  credit_key: string | null;
  surplus: boolean;
  currency: string;
};
type Money = { amount_minor: number; currency: string };
export type ServiceAmount = { lineId: string; amountMinor: number };
type Facts = {
  service?: { item_id: number };
  payable?: Money & { payable_id: number; beneficiary: string; kind: string };
  remittance?: Money & { payable_id: number; beneficiary: string; kind: string };
  commission?: Money & { payable_id: number; beneficiary: string; source_key: string };
  changes?: (Money & {
    payable_id: number;
    trigger_event: number;
    rule_version: number;
    direction: string;
  })[];
  pending?: { purpose: string; source_key: string; rule_version: number }[];
  header: {
    event_id: number;
    terms_id: number;
    case_id: number;
    action: string;
    object_key: string;
    revision: number;
    previous_id: number | null;
    id: number;
    command: unknown;
  };
  refund: (Money & { aftercare_key: string; basis_digest: string }) | null;
  refunds:
    | {
        part: Money & { source_key: string; source_revision: number; destination_ref: string };
        source: Source;
        right: { origin_line: string | null; surplus_root_id: number | null };
      }[]
    | null;
  settlement: (Money & { beneficiary: string; destination_ref: string }) | null;
  allocations:
    | {
        part: Money & { payable_id: number; allocation_revision: number };
        payable: { kind: string };
        source: Source | null;
      }[]
    | null;
  attempt: (Money & { attempt_key: string; hold_key: string; approval_id: number }) | null;
  transaction:
    | (Money & {
        channel: string;
        merchant_account_id: number;
        direction: string;
        normalized: string;
        normalization_version: number;
        attempt_key: string | null;
      })
    | null;
  evidence: {
    reference: string;
    content_digest: string;
    source: string;
    settlement?: { reference?: string; occurredAt?: string };
  } | null;
};

export function signOutflow(
  ctx: DeliveryContext,
  cmd: OutflowCommand,
  receipt: OutflowReceipt,
  event: number,
  fact: string,
  body: string,
) {
  const customer = "expectedCustomerID" in cmd;
  const kind = customer ? "customer" : "staff";
  const actor = customer ? cmd.expectedCustomerID : cmd.expectedActorID;
  return createHmac("sha256", ctx.p.secret)
    .update(
      JSON.stringify([
        cmd.protocol + "/" + kind,
        actor,
        event,
        digestOutflowReceipt(cmd, receipt, fact),
        body,
      ]),
    )
    .digest("hex");
}
export async function signedOutflows(ctx: DeliveryContext, caseID: number) {
  const { rows } =
    await ctx.query(sql`SELECT o.event_id,e.actor_kind,e.actor_id,e.operation_key,e.action,e.input_digest,e.fact_digest,
 r.object_id,r.revision,r.result_code,r.signature
 FROM finance_outflows o LEFT JOIN finance_events e ON e.id=o.event_id
 LEFT JOIN finance_receipts r ON r.event_id=o.event_id
 WHERE o.case_id=${caseID} ORDER BY o.event_id`);
  const result = [];
  const previous = new Map<string, number>();
  for (const row of rows) {
    const event = Number(row.event_id);
    const body = await outflowFacts(ctx, event);
    const facts: Facts = JSON.parse(body);
    const h = facts.header;
    // Storage-only metadata is sealed with the immutable row. The input protocol stays closed.
    const {
      refundRecord,
      startedAt,
      refundImpact,
      recoveryImpact,
      commissionLines,
      serviceReviews,
      ...intent
    } = h.command as Record<string, unknown>;
    const cmd = parseOutflow(intent);
    if (
      refundRecord !== undefined &&
      (typeof refundRecord !== "string" || !("aftercareKey" in cmd))
    )
      return fail(503);
    if (
      startedAt !== undefined &&
      (cmd.action !== "start-outflow" ||
        typeof startedAt !== "string" ||
        !Number.isFinite(Date.parse(startedAt)))
    )
      return fail(503);
    if (
      refundImpact !== undefined &&
      (cmd.action !== "verify-outflow" || cmd.hold.kind !== "refund")
    )
      return fail(503);
    if (
      (recoveryImpact !== undefined) !==
      (cmd.action === "review-outflow-reversal" && cmd.decision === "approve")
    )
      return fail(503);
    const customer = "expectedCustomerID" in cmd;
    const actor = customer ? cmd.expectedCustomerID : cmd.expectedActorID;
    const kind = customer ? "customer" : "staff";
    const receipt = parseOutflowReceipt({
      protocol: cmd.protocol,
      action: row.action,
      operationKey: row.operation_key,
      objectID: row.object_id,
      revision: Number(row.revision),
      resultCode: row.result_code,
    });
    if (
      h.case_id !== caseID ||
      cmd.caseID !== caseID ||
      h.event_id !== event ||
      h.action !== cmd.action ||
      h.previous_id !== (previous.get(h.object_key) ?? null) ||
      row.actor_kind !== kind ||
      row.actor_id !== actor ||
      receipt.resultCode !== "recorded" ||
      receipt.revision !== cmd.expectedRevision + 1 ||
      row.input_digest !== digestOutflow(cmd) ||
      typeof row.signature !== "string" ||
      typeof row.fact_digest !== "string"
    )
      return fail(503);
    const expected = signOutflow(ctx, cmd, receipt, event, row.fact_digest, body);
    if (
      expected.length !== row.signature.length ||
      !timingSafeEqual(Buffer.from(expected), Buffer.from(row.signature))
    )
      return fail(503);
    previous.set(h.object_key, h.id);
    result.push({
      serviceReviews,
      commissionLines: commissionLines as ServiceAmount[] | undefined,
      refundRecord,
      startedAt,
      refundImpact,
      recoveryImpact,
      event,
      cmd,
      facts,
      receipt,
      input: row.input_digest,
      objectID: receipt.objectID,
    });
  }
  return result;
}

export type SignedOutflow = Awaited<ReturnType<typeof signedOutflows>>[number];

export async function readOutflowParts(
  ctx: DeliveryContext,
  caseID: number,
): Promise<ReadonlyMap<string, Part>> {
  const { readBalances } = await import("./balances");
  const state = await readBalances(ctx, caseID);
  if (state.status !== "known") return fail(503);
  const parts = new Map<string, Part>();
  for (const p of state.payments) {
    for (const [key, d] of p.details) parts.set(key, { A: d.amount - d.moved, ...d.outflow });
    for (const [key, part] of p.surplus) parts.set(key, { ...part });
  }
  return parts;
}

// A reassignment carries the payment revision across cases. As with transfers,
// follow only changes to the shared roots, never another case's installments.
export async function sharedOutflowVersions(
  ctx: DeliveryContext,
  caseID: number,
  rootIDs: number[],
) {
  const ticks = new Map<number, { caseID: number; termsID: number; roots: Set<number> }>();
  if (!rootIDs.length) return ticks;
  const roots = new Set(rootIDs);
  const { rows } = await ctx.query(sql`SELECT DISTINCT case_id FROM finance_outflow_sources
   WHERE case_id<>${caseID} AND root_id=ANY(${"{" + rootIDs.join(",") + "}"}::integer[])`);
  for (const owner of rows) {
    const approvals = new Map<number, Source[]>();
    const verified = new Map<number, Source[]>();
    const key = (s: Source) => s.detail_id ?? s.credit_key ?? s.source_key;
    for (const { event, cmd, facts } of await signedOutflows(ctx, Number(owner.case_id))) {
      let sources: Source[];
      if (cmd.action === "approve-refund" || cmd.action === "approve-settlement") {
        sources =
          cmd.action === "approve-refund"
            ? (facts.refunds ?? fail(503)).map((r) => r.source)
            : (facts.allocations ?? fail(503))
                .filter((a) => a.payable.kind === "remittance")
                .map((a) => a.source ?? fail(503));
        approvals.set(event, sources);
      } else if (
        cmd.action === "cancel-outflow" ||
        cmd.action === "fail-outflow" ||
        cmd.action === "verify-outflow"
      ) {
        const hold = cmd.hold;
        sources = approvals.get(hold.approvalID) ?? fail(503);
        if (hold.kind === "refund") sources = sources.filter((s) => key(s) === hold.allocationKey);
        if (cmd.action === "verify-outflow") verified.set(event, sources);
      } else if (cmd.action === "review-outflow-reversal" && cmd.decision === "approve") {
        sources = verified.get(cmd.originalEventID) ?? fail(503);
      } else if (cmd.action === "verify-remittance-return") {
        sources = (verified.get(cmd.originalEventID) ?? fail(503)).filter(
          (s) => key(s) === cmd.allocationKey,
        );
      } else continue;
      const affected = new Set(sources.map((s) => s.root_id).filter((id) => roots.has(id)));
      if (affected.size)
        ticks.set(event, { caseID: cmd.caseID, termsID: facts.header.terms_id, roots: affected });
    }
  }
  return ticks;
}

export const attemptStages = {
  "cancel-outflow": "cancelled",
  "start-outflow": "processing",
  "mark-outflow-unknown": "unknown",
  "record-outflow": "recorded",
  "verify-outflow": "verified",
  "fail-outflow": "failed",
} as const;
export type PartStage =
  "reversed" | "approved" | (typeof attemptStages)[keyof typeof attemptStages];

export function refundStages(rows: SignedOutflow[], approvalID: number) {
  const result = new Map<string, PartStage>();
  for (const { cmd } of rows) {
    if (cmd.action === "review-outflow-reversal" && cmd.decision === "approve") {
      const origin = rows.find((r) => r.event === cmd.originalEventID)?.cmd;
      if (
        origin?.action === "verify-outflow" &&
        origin.hold.kind === "refund" &&
        origin.hold.approvalID === approvalID
      )
        result.set(origin.hold.allocationKey, "reversed");
    }
    if ("hold" in cmd && cmd.hold.kind === "refund" && cmd.hold.approvalID === approvalID)
      result.set(cmd.hold.allocationKey, attemptStages[cmd.action]);
  }
  return result;
}
