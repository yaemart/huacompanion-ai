import { verifyAmendmentBinding } from "../finance/amendment-history";
import { sql } from "@payloadcms/db-postgres";
import type {
  QuoteV3FrozenLine,
  QuoteV3Stored,
  QuoteV3PrivateBundle,
} from "../../lib/quote-v3-types";
import { lifecycle } from "./amendment-actions";
import type { DeliveryContext } from "./resource-transaction";
import { id, resourceFail as fail } from "./resource-contract";

type Retained = { itemID: number; line: QuoteV3FrozenLine; done: number; retainedMinor: number };
type Archived = {
  kind: "cancel";
  revision: number;
  accepted: number;
  cancelled: number;
  reason: string;
  contact: string;
};
type Effective = {
  fingerprint: string;
  totalMinor: number;
  terms: Pick<
    QuoteV3Stored,
    "termsSource" | "title" | "terms" | "included" | "excluded" | "scope" | "currency"
  >;
  lines: Map<number, QuoteV3FrozenLine>;
  references: Map<string, QuoteV3PrivateBundle["lines"][number]["reference"]>;
  replacements: Map<string, string>;
  archived: Map<number, Archived>;
  paused: Set<number>;
  retained: Retained[];
};
// Confirmed actions form the append-only effective pointer. Its unique predecessor prevents forks.
export async function effectiveContract(
  ctx: DeliveryContext,
  base: QuoteV3Stored,
): Promise<Effective> {
  const caseID = base.serviceCase;
  const items = (
    await ctx.query(
      sql`SELECT id,line_id,unit,quantity,amendment_action_id FROM delivery_items WHERE service_case_id=${caseID} ORDER BY id`,
    )
  ).rows;
  const lines = new Map<number, QuoteV3FrozenLine>();
  const added = new Map<number, (typeof items)[number]>();
  for (const item of items) {
    if (item.amendment_action_id !== null) {
      added.set(id(item.id), item);
      continue;
    }
    const line = base.lines.find((l) => l.lineId === item.line_id);
    if (!line) return fail(503);
    lines.set(id(item.id), line);
  }
  const state: Effective = {
    fingerprint: base.contractFingerprint,
    totalMinor: base.totalMinor,
    terms: base,
    lines,
    references: new Map(),
    replacements: new Map(),
    archived: new Map(),
    paused: new Set(),
    retained: [],
  };
  const actions = (
    await ctx.query(sql`SELECT a.id,a.amendment_id,a.status,i.team_id FROM delivery_amendment_actions a
 JOIN service_cases c ON c.id=a.service_case_id JOIN inquiries i ON i.id=c.inquiry_id
 WHERE a.service_case_id=${caseID} AND (a.status='confirmed' OR (a.status='sent' AND EXISTS
 (SELECT 1 FROM delivery_amendment_slots s WHERE s.amendment_id=a.amendment_id))) ORDER BY a.id`)
  ).rows;
  for (const row of actions) {
    const { last, material, status } = await lifecycle(
      { ...ctx, teamID: id(row.team_id) },
      caseID,
      id(row.amendment_id),
    );
    const proposal = material.proposal;
    if (
      !last ||
      status !== row.status ||
      proposal.previousFingerprint !== state.fingerprint ||
      proposal.contractFingerprint !== base.contractFingerprint
    )
      return fail(503);
    for (const m of proposal.lines) {
      if (!("itemID" in m) || m.action === "keep") continue;
      if (
        !("done" in m) ||
        !m.original ||
        lines.get(m.itemID)?.lineId !== m.original.lineId ||
        state.archived.has(m.itemID)
      )
        return fail(503);
      if (status === "sent") {
        state.paused.add(m.itemID);
        continue;
      }
      if (m.next) state.replacements.set(m.original.lineId, m.next.lineId);
      state.archived.set(m.itemID, {
        kind: "cancel",
        revision: m.itemRevision,
        accepted: m.done,
        cancelled: m.remaining,
        reason: "客户签认合同变更",
        contact: m.original.responsibilitySnapshot.aftercare.name,
      });
      if (m.done)
        state.retained.push({
          itemID: m.itemID,
          line: m.original,
          done: m.done,
          retainedMinor: m.retainedMinor,
        });
    }
    if (status === "sent") continue;
    if (material.finance) await verifyAmendmentBinding(ctx, id(row.id));
    for (const { itemID, lineId } of last.assigned) {
      const item = added.get(itemID);
      const line = material.bundle?.quote.lines.find((l) => l.lineId === lineId);
      const ref = material.bundle?.lines.find((l) => l.lineId === lineId)?.reference;
      if (
        !item ||
        !line ||
        !ref ||
        item.amendment_action_id !== row.id ||
        item.line_id !== lineId ||
        item.unit !== line.unit ||
        item.quantity !== line.quantity
      )
        return fail(503);
      lines.set(itemID, line);
      state.references.set(lineId, ref);
      added.delete(itemID);
    }
    state.totalMinor = proposal.totalMinor;
    state.fingerprint = material.fingerprint;
    state.terms = proposal.terms;
  }
  if (added.size) return fail(503);
  return state;
}
