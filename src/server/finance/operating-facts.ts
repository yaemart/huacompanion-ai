import type { Payload } from "payload";
import type { CrmActor } from "../crm/access";
import {
  deliverySources,
  refundSource,
  serviceInterval,
  outstandingReturns,
  type Segment,
} from "./operating-sources";
import { readBalances } from "./balances";
import { requireStaffGrant } from "./grants";
import { signedOutflows, type SignedOutflow } from "./outflow-history";
import { fundsScope } from "./read";
import { fail } from "./receipts";
import { project } from "./settlement-position";
import { financeStorage } from "./storage";

type Entry = {
  sourceType: "finance-outflow";
  event: number;
  purpose: string;
  version: number;
  currency: string;
  amountMinor: string | null;
  refundSource?: ReturnType<typeof refundSource>;
  direction: string;
  payableID?: number;
  portions?: {
    payableID: number;
    amountMinor: string;
    originalEvent?: number;
    direction?: string;
  }[];
  originalEvent?: number;
};

// A fact can have several allocations. Keep the event as the unit of ingestion,
// and carry the payable identifier on each split or adjustment.
function operatingEntries(rows: SignedOutflow[], now: string) {
  const entries: Entry[] = [];
  const open = new Map<
    string,
    { event: number; status: string; currency: string; amountMinor: string }
  >();
  const obligations = [];
  const pending = [];
  const segments = new Map<string, Segment[]>();
  const adjustments = new Map<string, Entry>();
  for (const { event, cmd, facts } of rows) {
    if ("attemptKey" in cmd) {
      if (
        cmd.action === "start-outflow" ||
        cmd.action === "mark-outflow-unknown" ||
        cmd.action === "record-outflow"
      ) {
        const status =
          cmd.action === "record-outflow"
            ? "recorded"
            : cmd.action === "start-outflow"
              ? "processing"
              : "unknown";
        open.set(cmd.attemptKey, {
          event,
          status,
          currency: cmd.hold.currency,
          amountMinor: String(cmd.hold.amountMinor),
        });
      } else open.delete(cmd.attemptKey);
    }
    const id = (facts.payable ?? facts.commission ?? facts.remittance)?.payable_id;
    if (id) {
      const { source, state, net } = project(rows, id, now);
      const { approval, cmd: p } = source;
      const kind = p.basis.kind;
      const version = p.basis.kind === "commission" ? p.basis.ruleVersion : p.contractVersion;
      if (approval && p.basis.kind === "service") {
        const list = segments.get(p.basis.itemKey) ?? [];
        list.push(serviceInterval(rows, event, p.basis.segmentKey, id));
        segments.set(p.basis.itemKey, list);
      }
      if (approval)
        entries.push({
          sourceType: "finance-outflow",
          event: approval.event,
          purpose: kind,
          version,
          currency: p.currency,
          amountMinor: String(p.amountMinor),
          direction: "accrual",
          payableID: id,
        });
      obligations.push({
        payableID: id,
        sourceEvent: event,
        kind,
        version,
        currency: p.currency,
        status: state.status,
        approvedMinor: approval ? String(net) : null,
        paidMinor: String(state.settled),
        heldMinor: String(state.held),
        disputedMinor: String(state.disputed),
        recoveryMinor: String(state.recovery),
        refundPending: state.refundPending,
      });
    }
    for (const c of facts.changes ?? []) {
      // One adjustment event can affect several payables at the same version.
      const key = event + "/" + c.rule_version;
      let entry = adjustments.get(key);
      if (!entry) {
        entry = {
          sourceType: "finance-outflow",
          event,
          purpose: "adjustment",
          version: c.rule_version,
          currency: c.currency,
          amountMinor: "0",
          direction: c.direction,
          portions: [],
        };
        adjustments.set(key, entry);
        entries.push(entry);
      }
      if (entry.currency !== c.currency) return fail(503);
      entry.portions!.push({
        payableID: c.payable_id,
        amountMinor: String(c.amount_minor),
        originalEvent: c.trigger_event,
        direction: c.direction,
      });
      // Opposite directions remain separate. Never publish a misleading net amount.
      if (entry.direction !== c.direction) {
        entry.direction = "mixed";
        entry.amountMinor = null;
      } else if (entry.amountMinor !== null)
        entry.amountMinor = String(BigInt(entry.amountMinor) + BigInt(c.amount_minor));
    }
    const t = facts.transaction;
    if (t) {
      const purpose =
        cmd.action === "verify-outflow"
          ? cmd.hold.kind
          : cmd.action === "verify-remittance-return"
            ? "remittance-return"
            : "refund-reversal";
      const portions =
        cmd.action === "verify-outflow" && cmd.hold.kind === "settlement"
          ? cmd.hold.entries.map((e) => ({
              payableID: e.payableID,
              amountMinor: String(e.amountMinor),
            }))
          : undefined;
      entries.push({
        sourceType: "finance-outflow",
        event,
        purpose,
        version: cmd.termsVersion,
        currency: t.currency,
        ...(portions && { portions }),
        amountMinor: String(t.amount_minor),
        direction: t.direction,
        ...("originalEventID" in cmd && { originalEvent: cmd.originalEventID }),
      });
    }
    for (const gap of facts.pending ?? [])
      pending.push({ event, purpose: gap.purpose, version: gap.rule_version });
  }
  return {
    segments,
    entries: entries.sort((a, b) => a.event - b.event),
    open: [...open.values()],
    obligations,
    pending,
  };
}

// Internal P3c input only. No reports, customer identifiers, evidence or write capability.
// Require reconciliation authority over every actual payee before returning a whole case.
export function readOperatingFacts(p: Payload, user: CrmActor, caseID: number) {
  return financeStorage(p, true, async (ctx) => {
    const scope = (await fundsScope(ctx, user, caseID)) ?? fail(404);
    const authorize = (payee: { kind: "company" } | { kind: "provider"; id: number }) =>
      requireStaffGrant(ctx, user, {
        caseID,
        teamID: scope.teamID,
        payee,
        capability: "reconcile",
      });
    await authorize({ kind: "company" });
    const rows = await signedOutflows(ctx, caseID);
    const state = await readBalances(ctx, caseID);
    if (state.status !== "known") return fail(409);
    const payees = new Map(
      [...state.payments, ...state.installments].map(({ payee }) => [JSON.stringify(payee), payee]),
    );
    const check = async () => {
      for (const payee of payees.values()) if (payee.kind !== "company") await authorize(payee);
    };
    await check();
    const { segments, ...facts } = operatingEntries(rows, state.source.now);
    const { delivery, deposits } = await deliverySources(ctx, state, segments);
    for (const entry of facts.entries) {
      if (entry.purpose === "refund" || entry.purpose === "refund-reversal")
        entry.refundSource = refundSource(
          rows,
          state,
          entry.originalEvent ?? entry.event,
          deposits,
        );
    }
    const returns = outstandingReturns(rows, state);
    const current = await signedOutflows(ctx, caseID);
    if (
      current.length !== rows.length ||
      current.some((r, i) => r.event !== rows[i].event || r.input !== rows[i].input)
    )
      return fail(409);
    await check();
    await authorize({ kind: "company" });
    return { caseID, delivery, returns, ...facts };
  });
}
