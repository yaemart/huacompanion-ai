import { openAttempts } from "./outflow-day";
import { signedOutflows } from "./outflow-history";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { isDeepStrictEqual } from "node:util";
import { relationID } from "../../cms/access";
import { digestCommand } from "../../lib/finance/digest";
import { parseFinance } from "../../lib/finance/protocol";
import type { CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { checkedAdjustment } from "./adjustment-receipts";
import { availableTransfer } from "./transfer";
import { readBalances, type LedgerState } from "./balances";
import { correctionImpact, scope as correctionScope } from "./correction-scope";
import { reviewPayees, requireStaffGrant } from "./grants";
import { currentFinanceActor } from "./identity";
import { checkPayment, parsePayment } from "./payment-receipts";
import { fail } from "./receipts";
import { allowed } from "./staff-scope";
import { financeStorage } from "./storage";
import { movementEvent } from "./transfer-events";

const capabilities = [
  "verify-payment",
  "allocate",
  "transfer",
  "request-correction",
  "review-correction",
  "reconcile",
  "read-evidence",
] as const;
type Capability = (typeof capabilities)[number];
const key = (p: { kind: "company" } | { kind: "provider"; id: number }) =>
  p.kind === "company" ? 0 : p.id;

async function permissions(ctx: DeliveryContext, user: CrmActor, caseID: number) {
  const actor = await currentFinanceActor(ctx, user);
  const teamID = Number(relationID(actor.team));
  if (!teamID) return fail(404);
  const scope =
    await ctx.query(sql`SELECT c.revision FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id
 JOIN finance_term_scopes s ON s.case_id=c.id WHERE i.team_id=${teamID} AND c.id=${caseID}`);
  if (!scope.rows.length) return fail(404);
  const grants = new Map<Capability, Set<number>>();
  for (const action of capabilities) {
    const ids = await allowed(() => reviewPayees(ctx, user, teamID, caseID, action));
    if (ids?.length) grants.set(action, new Set(ids));
  }
  const payees = new Set<number>();
  for (const [cap, ids] of grants)
    if (cap !== "read-evidence") for (const id of ids) payees.add(id);
  if (!payees.size) return fail(404);
  return {
    actorID: Number(actor.id),
    teamID,
    caseID,
    caseRevision: Number(scope.rows[0].revision),
    grants,
    payees,
  };
}
type Access = Awaited<ReturnType<typeof permissions>>;

async function pendingQueue(ctx: DeliveryContext, user: CrmActor, a: Access) {
  const ids = a.grants.get("verify-payment");
  if (!ids) return [];
  const { rows } = await ctx.query(sql`SELECT p.* FROM finance_payments p
 WHERE p.case_id=${a.caseID} AND p.team_id=${a.teamID} AND p.command->>'action'='register-payment'
 AND coalesce((p.command->'payee'->>'id')::integer,0)=ANY(${"{" + [...ids].join(",") + "}"}::integer[])
 AND NOT EXISTS(SELECT 1 FROM finance_payment_reviews r WHERE r.payment_id=p.id)
 ORDER BY p.id`);
  const result = [];
  for (const row of rows) {
    const cmd = parsePayment(row.command, false);
    if (cmd.action !== "register-payment" || cmd.caseID !== a.caseID) return fail(503);
    const objectID = Number(row.id);
    await checkPayment(ctx, cmd, objectID, Number(row.event_id));
    const scope = { caseID: a.caseID, teamID: a.teamID, payee: cmd.payee };
    if (
      !(await allowed(() =>
        requireStaffGrant(
          ctx,
          user,
          { ...scope, capability: "verify-payment" },
          cmd.expectedActorID,
        ),
      ))
    )
      continue;
    const { amountMinor, currency, occurredAt, payee, channel, merchantAccountID } = cmd;
    result.push({
      objectID,
      expectedRevision: 1,
      paymentDigest: digestCommand(cmd),
      amountMinor,
      currency,
      occurredAt,
      payee,
      channel,
      merchantAccountID,
      canInspect: !!a.grants.get("read-evidence")?.has(key(payee)),
    });
  }
  return result;
}

async function transfers(ctx: DeliveryContext, a: Access, ledger: LedgerState) {
  const ids = a.grants.get("transfer");
  if (!ids) return [];
  const { rows } =
    await ctx.query(sql`SELECT event_id FROM finance_transfer_events t WHERE case_id=${a.caseID}
 AND consent_id IS NULL AND NOT EXISTS(SELECT 1 FROM finance_transfer_events r WHERE r.consent_id=t.event_id) ORDER BY event_id`);
  const result = [];
  for (const row of rows) {
    const objectID = Number(row.event_id);
    const original = await movementEvent(ctx, objectID);
    const { cmd } = original;
    if (cmd.action !== "authorize-transfer" || cmd.caseID !== a.caseID) return fail(503);
    if (
      !cmd.entries.every((e) => ids.has(key(e.payee))) ||
      cmd.expectedCaseRevision !== a.caseRevision ||
      !(await availableTransfer(ctx, ledger, original))
    )
      continue;
    const { termsVersion, termsDigest, effectiveFingerprint, payerCustomerID, entries, expiresAt } =
      cmd;
    result.push({
      objectID,
      expectedRevision: 1,
      consentDigest: digestCommand(cmd),
      termsVersion,
      termsDigest,
      effectiveFingerprint,
      payerCustomerID,
      entries,
      expiresAt,
    });
  }
  return result;
}

export async function readDesk(p: Payload, user: CrmActor, caseID: number) {
  return financeStorage(p, true, async (ctx) => {
    const a = await permissions(ctx, user, caseID);
    const { actorID, teamID, caseRevision, grants, payees } = a;
    const can = (cap: Capability, id: number) => grants.get(cap)?.has(id) ?? false;
    const pending = await pendingQueue(ctx, user, a);
    const ledger = await readBalances(ctx, caseID);
    const source = ledger.status === "known" ? ledger.source : null;
    const terms = source
      ? {
          termsVersion: source.version,
          termsDigest: source.digest,
          effectiveFingerprint: source.plan.effectiveFingerprint,
        }
      : null;
    const installments = ledger.installments
      .filter(
        (i) => payees.has(key(i.payee)) && source?.plan.lines.some((l) => l.lineId === i.lineId),
      )
      .map((i) => {
        const {
          lineId,
          installmentID,
          sourceVersion,
          lineRevision,
          installmentRevision,
          purpose,
          payee,
          beneficiary,
          currency,
          node,
        } = i;
        return {
          target: {
            lineId,
            installmentID,
            sourceVersion,
            lineRevision,
            installmentRevision,
            purpose,
            payee,
            beneficiary,
            currency,
          },
          node,
          gapMinor: String(i.gap),
          topUpMinor: source?.cancelled || i.blocked ? "0" : String(i.topUp),
        };
      });
    const payments = [];
    for (const pmt of ledger.payments) {
      const id = key(pmt.payee);
      if (!payees.has(id)) continue;
      const { id: objectID, revision: expectedRevision, originalEventID, currency, payee } = pmt;
      let review;
      if (pmt.pending && can("review-correction", id)) {
        const { cmd } = await checkedAdjustment(ctx, pmt.pending);
        if (
          cmd.action !== "request-correction" ||
          cmd.objectID !== objectID ||
          cmd.caseID !== caseID
        )
          return fail(503);
        const target = { objectID, expectedRevision, requestDigest: digestCommand(cmd) };
        const test = {
          ...target,
          action: "review-correction" as const,
          expectedActorID: actorID,
          expectedCaseRevision: caseRevision,
          caseID,
          protocol: "finance-v1" as const,
          operationKey: cmd.operationKey,
          decision: "reject" as const,
          reason: "复核",
        };
        if (await allowed(() => correctionScope(ctx, user, test, cmd))) {
          const c = cmd.change;
          review = {
            target,
            canApprove: !!(await allowed(() => correctionScope(ctx, user, test, cmd, true))),
            reason: cmd.reason,
            change: c.kind === "amend-evidence" ? { kind: c.kind } : c,
          };
        }
      }
      payments.push({
        objectID,
        expectedRevision,
        originalEventID,
        currency,
        payee,
        principalMinor: String(pmt.principal),
        unallocatedMinor: String(pmt.unallocated),
        held: !!pmt.pending || pmt.reconciliationHold,
        review,
        canInspect: can("read-evidence", id),
        canAllocate:
          can("allocate", id) && !pmt.pending && !pmt.reconciliationHold && pmt.unallocated > 0n,
        canCorrect: can("request-correction", id) && !pmt.pending && pmt.principal > 0n,
      });
    }
    const providers = grants.get("reconcile") ?? new Set<number>();
    const journal = providers.size ? await signedOutflows(ctx, caseID) : [];
    const openOutflows = [...providers].map((provider) => ({
      provider,
      count: openAttempts(journal, ledger, provider).length,
    }));
    const moves = ledger.status === "known" ? await transfers(ctx, a, ledger) : [];
    if (!isDeepStrictEqual(a, await permissions(ctx, user, caseID))) return fail(403);
    return {
      actorID,
      teamID,
      caseID,
      caseRevision,
      pending,
      payments,
      terms,
      installments,
      moves,
      openOutflows,
      reconcile: [...(grants.get("reconcile") ?? [])],
    };
  });
}
export type DeskView = Awaited<ReturnType<typeof readDesk>>;

export async function previewCorrection(p: Payload, user: CrmActor, input: unknown) {
  let cmd;
  try {
    cmd = parseFinance(input);
  } catch {
    return fail(400);
  }
  if (cmd.action !== "request-correction") return fail(400);
  const request = cmd;
  return financeStorage(p, true, async (ctx) => {
    const impactDigest = await correctionImpact(ctx, user, request);
    await correctionScope(ctx, user, request, request);
    return { impactDigest };
  });
}
