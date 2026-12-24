import { createHash } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import { dueInstallments } from "../../lib/finance/terms";
import type { PaymentTarget } from "../delivery/payment-gate";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { dbTime } from "../delivery/capacity";
import { readBalances } from "./balances";
import { fail } from "./receipts";
import { assertFinanceOwner } from "./storage";

export type GatePhase = "schedule" | "start" | "work";
export type GateResult =
  | { payment: "pending" }
  | {
      payment: "verified" | "no-prepayment";
      proofID: number;
      proofDigest: string;
      phase: GatePhase;
      checkedAt: string;
      validUntil: string;
    };
const pending = { payment: "pending" } as const;

// This is a decision for one action, never a reusable clearance. The caller's
// transaction owns the resource and ledger locks. Re-sample time after both.
export async function fundsGate(
  ctx: DeliveryContext,
  target: PaymentTarget,
  phase: GatePhase,
  now: string,
): Promise<GateResult> {
  try {
    const state = await readBalances(ctx, target.caseID);
    if (state.status !== "known") return pending;
    const { source, installments, payments } = state;
    const { plan } = source;
    const line = plan.lines.find((l) => l.lineId === target.lineId);
    const end = source.serviceEnds.get(target.itemID);
    if (
      !line ||
      !end ||
      source.cancelled ||
      source.archived.has(target.itemID) ||
      source.blocked.has(target.itemID) ||
      source.items.get(target.lineId) !== target.itemID ||
      plan.caseID !== target.caseID ||
      plan.quoteID !== target.quoteID ||
      plan.quoteRevision !== target.quoteRevision ||
      plan.contractFingerprint !== target.contractFingerprint
    )
      return pending;
    // A carried line keeps its original agreement clock after sibling amendments.
    const signedAt = source.versions.find((v) =>
      v.plan.lines.some((l) => l.lineId === line.lineId && l.sourceVersion === line.sourceVersion),
    )?.signedAt;
    if (!signedAt) return fail(503);
    const roots = "{" + payments.map((p) => p.rootID).join(",") + "}";
    const blocks = await ctx.query(
      sql`SELECT root_id FROM finance_adjustment_blocks WHERE root_id=ANY(${roots}::integer[])`,
    );
    const held = new Set(blocks.rows.map((r) => Number(r.root_id)));
    await assertFinanceOwner(ctx);
    const checkedAt = await dbTime(ctx);
    if (checkedAt < now || checkedAt >= end) return pending;
    const due = dueInstallments(line, { node: phase, signedAt, now: checkedAt });
    const facts = [];
    let until = Date.parse(end);
    for (const part of line.installments) {
      if (!due.includes(part)) {
        const d = part.deadline;
        if ("at" in d) until = Math.min(until, Date.parse(d.at));
        else if (d.event === "terms-signed")
          until = Math.min(until, Date.parse(signedAt) + d.afterSeconds * 1000);
        continue;
      }
      const item = installments.find((i) => i.installmentID === part.installmentID);
      if (
        !item ||
        item.itemID !== target.itemID ||
        item.lineId !== target.lineId ||
        item.amount !== BigInt(part.amountMinor)
      )
        return fail(503);
      if (
        item.blocked ||
        item.gap !== 0n ||
        item.frozen > 0n ||
        source.closed.has(part.installmentID)
      )
        return pending;
      const matches = payments.filter((p) => (p.amounts.get(part.installmentID) ?? 0n) > 0n);
      if (matches.some((p) => p.pending || p.reconciliationHold || held.has(p.rootID)))
        return pending;
      if (matches.reduce((n, p) => n + p.amounts.get(part.installmentID)!, 0n) !== item.assigned)
        return fail(503);
      facts.push([
        part.installmentID,
        item.lineRevision,
        item.installmentRevision,
        String(item.assigned),
        ...(item.R || item.H || item.S || item.J
          ? [String(item.R), String(item.H), String(item.S), String(item.J)]
          : []),
        matches.map((p) => [
          p.rootID,
          p.revision,
          p.evidenceEventID,
          p.events,
          String(p.amounts.get(part.installmentID)),
        ]),
      ]);
    }
    const payment = line.prepayment === "required" ? "verified" : "no-prepayment";
    const validUntil = new Date(until).toISOString();
    const proofID = source.termsID;
    const proofDigest = createHash("sha256")
      .update(
        JSON.stringify([
          "finance-gate-v1",
          proofID,
          source.version,
          source.digest,
          plan.effectiveFingerprint,
          target.itemID,
          line.lineId,
          line.sourceVersion,
          signedAt,
          phase,
          payment,
          checkedAt,
          validUntil,
          facts,
        ]),
      )
      .digest("hex");
    return { payment, proofID, proofDigest, phase, checkedAt, validUntil };
  } catch {
    // A missing ledger, malformed evidence or invalid owner cannot authorize a fixture fallback.
    return fail(503);
  }
}
