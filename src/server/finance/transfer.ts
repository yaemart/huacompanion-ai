import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { relationID } from "../../cms/access";
import { digestCommand } from "../../lib/finance/digest";
import { customerReceipt, financeReceipt } from "../../lib/finance/protocol";
import type {
  CustomerReceipt,
  FinanceReceipt,
  Transfer,
  TransferConsent,
} from "../../lib/finance/types";
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import { currentQuoteV3Customer, type QuoteV3CustomerPrincipal } from "../customer/quote-v3-auth";
import { hasBusinessCapability } from "../customer/access-read";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { FinancePrincipal } from "./commands";
import { currentFinanceActor } from "./identity";
import { customerGrant, requireBoundGrant } from "./grants";
import { CrmError } from "../../lib/crm";
import { readBalances, type LedgerState } from "./balances";
import { fail } from "./receipts";
import { withTermReceipt } from "./term-receipts";
import {
  appendMovement,
  exactConsent,
  movementEvent,
  type Movement,
  type Revocation,
} from "./transfer-events";
import { move } from "./transfer-balance";

type CustomerContext = DeliveryContext & { principal: QuoteV3CustomerPrincipal };
type StaffContext = DeliveryContext & { user: CrmActor };

async function rights(ctx: DeliveryContext, id: number, caseID: number) {
  const view = await customerGrant(ctx, id, caseID, "view-funds");
  const consent = await customerGrant(ctx, id, caseID, "authorize-transfer");
  if (
    !(await hasBusinessCapability(
      ctx.p,
      id,
      { kind: "service-case", id: caseID },
      "confirm-quote",
      ctx.req,
    ))
  )
    return fail(403);
  const { rows } =
    await ctx.query(sql`SELECT s.id FROM customer_grant_sources s JOIN customer_business_grants g ON g.id=s.grant_id
 WHERE g.customer_id=${id} AND g.target_kind='service-case' AND g.service_case_id=${caseID}
 AND g.capability='confirm-quote' AND s.revoked_at IS NULL ORDER BY s.id`);
  if (!rows.length) return fail(403);
  return [view.id, consent.id, ...view.sources, 0, ...rows.map((r) => Number(r.id))];
}

async function customer(ctx: CustomerContext, cmd: TransferConsent | Revocation) {
  const actor = await currentQuoteV3Customer(ctx.p, ctx.principal, ctx.req);
  if (actor.id !== cmd.expectedCustomerID) return fail(403);
  return rights(ctx, actor.id, cmd.caseID);
}
async function staff(ctx: StaffContext, cmd: Transfer) {
  const actor = await currentFinanceActor(ctx, ctx.user);
  if (actor.id !== cmd.expectedActorID) return fail(403);
  const teamID = relationID(actor.team);
  if (!teamID) return fail(404);
  const grant = await requireBoundGrant(ctx, Number(actor.id), {
    caseID: cmd.caseID,
    capability: "transfer",
    payee: cmd.entries[0].payee,
    teamID: Number(teamID),
  });
  return grant.result.objectID;
}

export async function existingMovement(
  ctx: DeliveryContext,
  actor: FinancePrincipal,
  key: string,
  input?: Movement,
) {
  const id =
    actor.kind === "staff"
      ? (await recheckNativeStaff(ctx.p, actor.user, ctx.req)).id
      : (await currentQuoteV3Customer(ctx.p, actor.customer, ctx.req)).id;
  const { rows } = await ctx.query(
    sql`SELECT id,action FROM finance_events WHERE actor_kind=${actor.kind} AND actor_id=${id} AND operation_key=${key}`,
  );
  if (!rows.length) return null;
  if (!["transfer", "authorize-transfer", "revoke-transfer"].includes(String(rows[0].action)))
    return input ? fail(409) : null;
  const { cmd, receipt } = await movementEvent(ctx, Number(rows[0].id));
  if (cmd.action === "transfer" && actor.kind === "staff")
    await staff({ ...ctx, user: actor.user }, cmd);
  else if (cmd.action !== "transfer" && actor.kind === "customer")
    await customer({ ...ctx, principal: actor.customer }, cmd);
  else return fail(403);
  if (input && digestCommand(input) !== digestCommand(cmd)) return fail(409);
  return receipt;
}

async function openConsent(ctx: DeliveryContext, cmd: Transfer | Revocation) {
  const { rows } =
    await ctx.query(sql`SELECT t.event_id FROM finance_transfer_events t JOIN finance_events e ON e.id=t.event_id
 WHERE t.event_id=${cmd.objectID} AND t.case_id=${cmd.caseID} AND t.consent_id IS NULL
 AND e.customer_id=${cmd.action === "transfer" ? cmd.payerCustomerID : cmd.expectedCustomerID} FOR UPDATE OF t`);
  if (!rows.length) return fail(404);
  const original = await movementEvent(ctx, cmd.objectID);
  if (
    original.cmd.action !== "authorize-transfer" ||
    !exactConsent(original.cmd, cmd) ||
    (await ctx.query(sql`SELECT 1 FROM finance_transfer_events WHERE consent_id=${cmd.objectID}`))
      .rows.length
  )
    return fail(409);
  return original;
}

export async function authorizeTransfer(
  ctx: CustomerContext,
  cmd: TransferConsent,
): Promise<CustomerReceipt> {
  await customer(ctx, cmd);
  const state = await readBalances(ctx, cmd.caseID);
  if (state.status !== "known") return fail(409);
  const pairs = await move(ctx, state, cmd);
  const snapshot = { rights: await customer(ctx, cmd), pairs };
  return customerReceipt(await appendMovement(ctx, cmd, state.source.termsID, snapshot));
}

// Evaluate each consent in isolation. move updates its working balances, so a preview
// must never consume the candidate amount from the next consent or the rendered ledger.
export async function availableTransfer(
  ctx: DeliveryContext,
  state: LedgerState,
  original: Awaited<ReturnType<typeof movementEvent>>,
) {
  const { cmd, terms, snapshot } = original;
  if (cmd.action !== "authorize-transfer" || state.source.termsID !== terms) return false;
  try {
    const pairs = await move(ctx, structuredClone(state), cmd, snapshot.pairs);
    if (
      !same(pairs, snapshot.pairs) ||
      !same(snapshot.rights, await rights(ctx, cmd.payerCustomerID, cmd.caseID))
    )
      return false;
    const { rows } = await ctx.query(
      sql`SELECT clock_timestamp()<${cmd.expiresAt}::timestamptz AS live`,
    );
    return rows[0]?.live === true;
  } catch (e) {
    if (e instanceof CrmError && [403, 404, 409].includes(e.status)) return false;
    throw e;
  }
}

export async function applyTransfer(ctx: StaffContext, cmd: Transfer): Promise<FinanceReceipt> {
  const grantID = await staff(ctx, cmd);
  const { terms, snapshot } = await openConsent(ctx, cmd);
  const state = await readBalances(ctx, cmd.caseID, terms);
  if (state.status !== "known") return fail(409);
  const pairs = await move(ctx, state, cmd, snapshot.pairs);
  if (
    !same(pairs, snapshot.pairs) ||
    !same(snapshot.rights, await rights(ctx, cmd.payerCustomerID, cmd.caseID))
  )
    return fail(409);
  if ((await staff(ctx, cmd)) !== grantID) return fail(409);
  return financeReceipt(await appendMovement(ctx, cmd, terms, snapshot, grantID));
}

async function revoke(ctx: CustomerContext, cmd: Revocation) {
  const current = await customer(ctx, cmd);
  const original = await openConsent(ctx, cmd);
  const { rows } = await ctx.query(
    sql`SELECT revision FROM service_cases WHERE id=${cmd.caseID} FOR UPDATE`,
  );
  if (Number(rows[0]?.revision) !== cmd.expectedCaseRevision) return fail(409);
  return customerReceipt(
    await appendMovement(ctx, cmd, original.terms, original.snapshot, undefined, current),
  );
}

export function submitTransfer(p: Payload, user: CrmActor, cmd: Transfer) {
  return withTermReceipt(
    p,
    async (ctx) => {
      const r = await existingMovement(ctx, { kind: "staff", user }, cmd.operationKey, cmd);
      return r && financeReceipt(r);
    },
    (ctx) => applyTransfer({ ...ctx, user }, cmd),
  );
}
export function submitConsent(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  cmd: TransferConsent | Revocation,
) {
  return withTermReceipt(
    p,
    async (ctx) => {
      const r = await existingMovement(
        ctx,
        { kind: "customer", customer: principal },
        cmd.operationKey,
        cmd,
      );
      return r && customerReceipt(r);
    },
    (ctx) =>
      cmd.action === "authorize-transfer"
        ? authorizeTransfer({ ...ctx, principal }, cmd)
        : revoke({ ...ctx, principal }, cmd),
  );
}
