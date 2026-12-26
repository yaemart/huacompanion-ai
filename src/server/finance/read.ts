import { signedOutflows } from "./outflow-history";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { isOperator, isFinance, relationID } from "../../cms/access";
import { parseDay } from "../../lib/finance/protocol";
import { CrmError } from "../../lib/crm";
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { QuoteV3CustomerPrincipal } from "../customer/quote-v3-auth";
import { readBalances, type LedgerState } from "./balances";
import { dailyReport, type Day } from "./daily-report";
import { requireCustomerGrant, requireStaffGrant, reviewPayees } from "./grants";
import { dayGrant } from "./reconcile";
import { fail, verifyGrant } from "./receipts";
import { checkPayment, parsePayment } from "./payment-receipts";
import { protectedFinance } from "./transaction";
import { financeStorage } from "./storage";

export type FinanceQuery = {
  caseID: number;
  offset?: number;
  limit?: number;
  lineId?: string;
  evidencePaymentID?: number;
  outflowEvidenceEventID?: number;
  outflowSearch?: string;
  beneficiaryRef?: string;
  day?: Day;
};
type Ledger = Awaited<ReturnType<typeof readBalances>>;
type Part = LedgerState["installments"][number];
const provider = (p: Part["payee"]) => (p.kind === "company" ? 0 : p.id);
export function line(part: Part, state: Ledger) {
  const review =
    part.blocked ||
    part.frozen > 0n ||
    part.H > 0n ||
    state.payments.some(
      (p) => p.reconciliationHold && (p.amounts.get(part.installmentID) ?? 0n) > 0n,
    );
  return {
    lineId: part.lineId,
    installmentID: part.installmentID,
    currency: part.currency,
    node: part.node,
    deadline: part.deadline,
    dueAtSchedule: part.dueAtSchedule,
    amountMinor: String(part.amount),
    coveredMinor: String(part.amount - part.gap),
    gapMinor: String(part.gap),
    reason: review ? "review" : part.gap > 0n ? "unpaid" : null,
  };
}
export type CustomerFundsView = { caseID: number; installments: ReturnType<typeof line>[] };
type PaymentView = {
  paymentID: number;
  sourceKey: string;
  currency: string;
  class: "company" | "direct";
  verifiedMinor: string;
  unallocatedMinor: string;
  held: boolean;
};
export type StaffFundsView = CustomerFundsView & {
  total: number;
  payments: PaymentView[];
  cash: {
    payee: Part["payee"];
    currency: string;
    huaCashMinor: string;
    serviceMinor: string;
    depositMinor: string;
    collectionMinor: string;
    directMinor: string;
    unallocatedMinor: string;
  }[];
  outflowEvidence?: { eventID: number; reference: string };
  outflowPage?: Awaited<ReturnType<typeof dailyReport>>["rows"];
  statement?: {
    currency: string;
    businessDate: string;
    kind: string;
    direction: string;
    amountMinor: string;
  }[];
  evidence?: { paymentID: number; reference: string };
  day?: Awaited<ReturnType<typeof dailyReport>>;
};
const id = (x: number) => Number.isSafeInteger(x) && x > 0 && x <= 2147483647;
function query(raw: FinanceQuery) {
  try {
    const { caseID, limit = 50, offset = 0, lineId, evidencePaymentID, day } = raw;
    const { outflowSearch, outflowEvidenceEventID, beneficiaryRef } = raw;
    const modes = [outflowSearch, outflowEvidenceEventID, beneficiaryRef].filter(
      (x) => x !== undefined,
    ).length;
    if (
      modes > 1 ||
      (modes && !day) ||
      (outflowEvidenceEventID !== undefined && !id(outflowEvidenceEventID)) ||
      (outflowSearch !== undefined &&
        (typeof outflowSearch !== "string" || outflowSearch.length > 64)) ||
      (beneficiaryRef !== undefined &&
        (typeof beneficiaryRef !== "string" ||
          !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(beneficiaryRef))) ||
      !id(caseID) ||
      !id(limit) ||
      limit > 100 ||
      !Number.isSafeInteger(offset) ||
      offset < 0 ||
      (lineId !== undefined &&
        (typeof lineId !== "string" ||
          lineId.length === 0 ||
          lineId.length > 64 ||
          day !== undefined ||
          evidencePaymentID !== undefined)) ||
      (evidencePaymentID !== undefined && (!id(evidencePaymentID) || day !== undefined)) ||
      Object.keys(raw).some(
        (k) =>
          ![
            "caseID",
            "limit",
            "offset",
            "lineId",
            "evidencePaymentID",
            "day",
            "outflowSearch",
            "outflowEvidenceEventID",
            "beneficiaryRef",
          ].includes(k),
      )
    )
      throw Error();
    return {
      caseID,
      limit,
      offset,
      lineId,
      evidencePaymentID,
      outflowSearch,
      outflowEvidenceEventID,
      beneficiaryRef,
      day: day === undefined ? undefined : parseDay(day),
    };
  } catch {
    throw new CrmError("资金查询无效", 400);
  }
}
export function readCustomerFunds(
  p: Payload,
  c: QuoteV3CustomerPrincipal,
  caseID: number,
): Promise<CustomerFundsView> {
  return protectedFinance(() =>
    financeStorage(p, true, async (ctx) => {
      if (!id(caseID)) return fail(404);
      await requireCustomerGrant(ctx, c, caseID, "view-funds");
      const state = await readBalances(ctx, caseID);
      const installments = state.installments.map((part) => line(part, state));
      await requireCustomerGrant(ctx, c, caseID, "view-funds");
      return { caseID, installments };
    }),
  );
}

export async function fundsScope(ctx: DeliveryContext, user: CrmActor, caseID: number) {
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  const teamID = relationID(actor.team);
  if (!teamID) return null;
  const { rows } =
    await ctx.query(sql`SELECT 1 FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id
 WHERE c.id=${caseID} AND i.team_id=${teamID}`);
  if (!rows.length) return null;
  if (!isFinance(actor))
    return isOperator(actor) ? { teamID, all: true, payees: new Set<number>() } : null;
  const grants =
    await ctx.query(sql`SELECT g.id FROM finance_grants g JOIN finance_staff_bindings b ON b.id=g.binding_id
 WHERE b.staff_id=${actor.id} AND g.team_id=${teamID} AND g.case_id=${caseID} AND g.command->>'action'='grant-staff'
 AND g.command->>'capability' IN ('verify-payment','allocate','reconcile','review-correction','request-correction','transfer')
 AND NOT EXISTS(SELECT 1 FROM finance_grants r WHERE r.revokes=g.id)`);
  const payees = new Set<number>();
  for (const r of grants.rows) {
    const g = await verifyGrant(ctx, Number(r.id));
    if (g.active) payees.add(Number(g.provider ?? 0));
  }
  return { teamID, all: false, payees };
}
type Scope = NonNullable<Awaited<ReturnType<typeof fundsScope>>>;
export function visibleInstallments(state: Ledger, scope: Scope) {
  return state.installments.filter((i) => scope.all || scope.payees.has(provider(i.payee)));
}
export async function recheckFundsScope(
  ctx: DeliveryContext,
  user: CrmActor,
  caseID: number,
  scope: Scope,
) {
  const current = await fundsScope(ctx, user, caseID);
  if (
    !current ||
    scope.teamID !== current.teamID ||
    current.all !== scope.all ||
    [...scope.payees].some((i) => !current.payees.has(i))
  )
    return fail(403);
}
async function inspect(
  ctx: DeliveryContext,
  user: CrmActor,
  teamID: number,
  caseID: number,
  paymentID: number,
  state: Ledger,
) {
  const allowed = await reviewPayees(ctx, user, teamID, caseID, "read-evidence");
  const payment = state.payments.find(
    (p) => allowed.includes(provider(p.payee)) && p.id === paymentID,
  );
  if (!payment) {
    const { rows } =
      await ctx.query(sql`SELECT p.* FROM finance_payments p WHERE p.id=${paymentID} AND p.case_id=${caseID} AND p.team_id=${teamID}
      AND p.command->>'action'='register-payment' AND coalesce((p.command->'payee'->>'id')::integer,0)=ANY(${"{" + allowed.join(",") + "}"}::integer[])
      AND NOT EXISTS(SELECT 1 FROM finance_payment_reviews r WHERE r.payment_id=p.id)`);
    if (!rows.length) return fail(404);
    const cmd = parsePayment(rows[0].command, false);
    if (cmd.action !== "register-payment" || cmd.caseID !== caseID) return fail(503);
    const scope = { caseID, teamID, payee: cmd.payee };
    const permit = async () => {
      await requireStaffGrant(
        ctx,
        user,
        { ...scope, capability: "verify-payment" },
        cmd.expectedActorID,
      );
      return requireStaffGrant(ctx, user, { ...scope, capability: "read-evidence" });
    };
    const actor = await permit();
    await checkPayment(ctx, cmd, paymentID, Number(rows[0].event_id));
    const reference = cmd.evidence.reference;
    await ctx.query(
      sql`INSERT INTO finance_evidence_reads(staff_id,case_id,payment_id,evidence) VALUES(${actor.id},${caseID},${paymentID},${reference})`,
    );
    await permit();
    return { paymentID, reference };
  }
  const scope = { teamID, caseID, capability: "read-evidence" as const, payee: payment.payee };
  const actor = await requireStaffGrant(ctx, user, scope);
  const { rows } = await ctx.query(sql`SELECT e.reference FROM finance_payment_roots r
 LEFT JOIN finance_adjustments a ON a.event_id=${payment.evidenceEventID} AND a.root_id=r.id
 LEFT JOIN finance_adjustments request ON request.event_id=a.request_event
 JOIN finance_payment_evidence e ON e.reference=coalesce((request.command->'change'->'replacement'->>'reference')::uuid,r.evidence)
 WHERE r.id=${payment.rootID} AND e.case_id=${caseID}`);
  if (!rows.length) return fail(404);
  const reference = String(rows[0].reference);
  await ctx.query(sql`INSERT INTO finance_evidence_reads(staff_id,case_id,payment_id,evidence)
 VALUES(${actor.id},${caseID},${paymentID},${reference})`);
  await requireStaffGrant(ctx, user, scope);
  return { paymentID, reference };
}
export async function readFinance(
  p: Payload,
  user: CrmActor,
  raw: FinanceQuery,
  missingScope: "empty" | "not-found" = "empty",
): Promise<StaffFundsView> {
  const {
    caseID,
    lineId,
    offset,
    limit,
    evidencePaymentID,
    day,
    outflowSearch,
    outflowEvidenceEventID,
    beneficiaryRef,
  } = query(raw);
  return protectedFinance(() =>
    financeStorage(p, !evidencePaymentID && !outflowEvidenceEventID, async (ctx) => {
      const view: StaffFundsView = { caseID, total: 0, installments: [], payments: [], cash: [] };
      const scope = await fundsScope(ctx, user, caseID);
      if (!scope) {
        if (missingScope === "not-found" || day || evidencePaymentID) return fail(404);
        return view;
      }
      if (day) await dayGrant(ctx, user, caseID, day);
      if (!scope.all && !scope.payees.size && !evidencePaymentID)
        return missingScope === "not-found" ? fail(404) : view;
      const state = await readBalances(ctx, caseID);
      if (evidencePaymentID) {
        view.evidence = await inspect(ctx, user, scope.teamID, caseID, evidencePaymentID, state);
        return view;
      }
      if (day && (outflowSearch !== undefined || outflowEvidenceEventID || beneficiaryRef)) {
        const report = await dailyReport(ctx, caseID, day, state);
        const allowed = report.rows.filter((r) => r.eventID !== undefined);
        if (outflowEvidenceEventID) {
          const grant = {
            teamID: scope.teamID,
            caseID,
            payee: day.payee,
            capability: "read-evidence" as const,
          };
          const actor = await requireStaffGrant(ctx, user, grant);
          const eventID = outflowEvidenceEventID;
          if (!allowed.some((r) => r.eventID === eventID)) return fail(404);
          const reference =
            (await signedOutflows(ctx, caseID)).find((r) => r.event === eventID)?.facts.evidence
              ?.reference ?? fail(404);
          await ctx.query(sql`INSERT INTO finance_outflow_reads(staff_id,case_id,event_id,evidence)
 VALUES(${actor.id},${caseID},${eventID},${reference})`);
          await requireStaffGrant(ctx, user, grant);
          view.outflowEvidence = { eventID, reference };
        } else if (beneficiaryRef) {
          const ids = new Set(
            (await signedOutflows(ctx, caseID)).flatMap(({ cmd: c, facts: f }) =>
              c.action === "propose-payable" && c.beneficiaryRef === beneficiaryRef
                ? [(f.payable ?? f.remittance ?? f.commission)?.payable_id]
                : [],
            ),
          );
          const items = allowed.flatMap((r) =>
            r.issues.includes("unverified")
              ? []
              : (r.portions ?? [])
                  .filter((part) => part.payableID && ids.has(part.payableID))
                  .map((part) => ({
                    currency: day.currency,
                    businessDate: day.businessDate,
                    kind: part.kind,
                    direction: r.direction,
                    amountMinor: part.amountMinor,
                  })),
          );
          view.total = items.length;
          view.statement = items.slice(offset, offset + limit);
        } else {
          const term = outflowSearch?.trim().toLowerCase() ?? "";
          const items = allowed.filter((r) =>
            [r.sourceKey, r.kind, ...r.issues, ...(r.portions ?? []).map((p) => p.kind)].some((s) =>
              s?.includes(term),
            ),
          );
          view.total = items.length;
          view.outflowPage = items.slice(offset, offset + limit);
        }
        await dayGrant(ctx, user, caseID, day);
        await recheckFundsScope(ctx, user, caseID, scope);
        return view;
      }
      const visible = visibleInstallments(state, scope);
      const filtered = visible.filter((i) => lineId === undefined || i.lineId === lineId);
      // Scope is checked before slicing. A page past the last visible row is still valid.
      if (missingScope === "not-found" && lineId && !filtered.length) return fail(404);
      view.total = filtered.length;
      view.installments = filtered.slice(offset, offset + limit).map((i) => line(i, state));
      if (!scope.all && !lineId)
        view.cash = state.groups
          .filter((g) => scope.payees.has(provider(g.payee)))
          .map((g) => ({
            payee: g.payee,
            currency: g.currency,
            huaCashMinor: String(g.huaCash),
            serviceMinor: String(g.service),
            depositMinor: String(g.deposits),
            collectionMinor: String(g.collections),
            directMinor: String(g.direct),
            unallocatedMinor: String(g.unallocated),
          }));
      if (!scope.all)
        view.payments = state.payments
          .filter((p) => scope.payees.has(provider(p.payee)))
          .filter((p) => !lineId || filtered.some((i) => p.amounts.has(i.installmentID)))
          .slice(offset, offset + limit)
          .map((p) => ({
            paymentID: p.id,
            sourceKey: "payment:" + p.id,
            currency: p.currency,
            class: p.payee.kind === "company" ? "company" : "direct",
            verifiedMinor: String(p.principal),
            unallocatedMinor: String(p.unallocated),
            held: !!p.pending || p.reconciliationHold,
          }));
      if (day) {
        view.day = await dailyReport(ctx, caseID, day, state);
        await dayGrant(ctx, user, caseID, day);
      }
      await recheckFundsScope(ctx, user, caseID, scope);
      return view;
    }),
  );
}
