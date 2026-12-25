import { sql } from "@payloadcms/db-postgres";
import { isAdmin, isFinance, isManager, isOperator, relationID } from "../../cms/access";
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import { currentQuoteV3Customer, type QuoteV3CustomerPrincipal } from "../customer/quote-v3-auth";
import { currentCaseViewSources } from "../customer/access-auth";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { assertFinanceOwner } from "./storage";
import { currentFinanceActor, financePersonID } from "./identity";
import { fail, verifyGrant, type GrantCommand } from "./receipts";

type StaffScope = Pick<
  Extract<GrantCommand, { action: "grant-staff" }>,
  "teamID" | "payee" | "capability"
> & { caseID: number };
type CustomerAction = Extract<GrantCommand, { action: "grant-customer" }>["capability"];
type Context = DeliveryContext;

export function eligibleForGrant(
  actor: Parameters<typeof isFinance>[0],
  capability: StaffScope["capability"],
) {
  if (
    capability === "record-service-evidence" ||
    capability === "register-payment" ||
    capability === "request-refund-for-case"
  )
    return isOperator(actor);
  if (
    [
      "approve-refund",
      "reject-refund",
      "approve-payable",
      "approve-settlement",
      "review-outflow-reversal",
      "resolve-dispute",
    ].includes(capability)
  )
    return isManager(actor);
  return isFinance(actor);
}

export async function service(ctx: Context, id: number, team?: number) {
  const { rows } =
    await ctx.query(sql`SELECT c.revision,i.team_id,i.owner_id FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id
   WHERE c.id=${id} ${ctx.readOnly ? sql`` : sql`FOR UPDATE OF c,i`}`);
  if (!rows[0]?.team_id || (team !== undefined && team !== rows[0].team_id)) return fail(404);
  return {
    owner: rows[0].owner_id,
    team: Number(rows[0].team_id),
    revision: Number(rows[0].revision),
  };
}

async function roster(ctx: Context, id: number, revoking = false) {
  const { rows } = await ctx.query(sql`SELECT r.*,b.id AS binding FROM finance_roster r
   JOIN staff s ON s.id=r.staff_id AND s.team_id=r.team_id AND (s.active OR ${revoking})
   LEFT JOIN finance_staff_bindings b ON b.staff_id=r.staff_id AND b.person_id=r.person_id AND b.roster_ref=r.roster_ref
   WHERE r.staff_id=${id}`);
  return rows[0];
}

export async function grantAdministrator(ctx: Context, user: CrmActor, lookup = false) {
  await assertFinanceOwner(ctx);
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  const root = await roster(ctx, Number(actor.id));
  if (
    !isAdmin(actor) ||
    !root?.binding ||
    root.authority !== true ||
    root.team_id !== relationID(actor.team)
  )
    return fail(lookup ? 404 : 403);
  return {
    id: actor.id,
    team: Number(root.team_id),
    person: root.person_id,
    provider: root.provider_id as number | null,
  };
}

// All roots are taken before the case. Outer quote and staff locks already serialize authority edits.
export async function authorizeGrant(
  ctx: Context,
  user: CrmActor,
  cmd: GrantCommand,
  lookup = false,
) {
  const actor = await grantAdministrator(ctx, user, lookup);
  if (cmd.expectedActorID !== actor.id) return fail(403);
  const staff = "targetStaffID" in cmd;
  const target = staff ? cmd.targetStaffID : cmd.targetCustomerID;
  if (!ctx.readOnly) {
    if (staff)
      await ctx.query(
        sql`SELECT id FROM staff WHERE id IN (${actor.id},${target}) ORDER BY id FOR UPDATE`,
      );
    else await ctx.query(sql`SELECT id FROM customer_accounts WHERE id=${target} FOR UPDATE`);
  }
  const member = staff ? await roster(ctx, target, cmd.action === "revoke-staff") : null;
  if (staff) {
    if (actor.id === target || actor.person === cmd.personID) return fail(403);
    if (!member || member.team_id !== actor.team) return fail(404);
    if (
      member.person_id !== cmd.personID ||
      (cmd.action === "bind-person" ? member.roster_ref !== cmd.rosterRef : !member.binding)
    )
      return fail(403);
  }
  let caseID: number | null = null;
  let sources: number[] = [];
  let revision = 0;
  if (cmd.action === "grant-staff") {
    // Management authority is independently provisioned, never delegated by a grant.
    if (cmd.scopeCaseID === null || cmd.capability === "manage-grants") return fail(403);
    if (
      cmd.teamID !== actor.team ||
      (cmd.payee.kind === "company" ? null : cmd.payee.id) !== actor.provider
    )
      return fail(404);
    caseID = cmd.scopeCaseID;
  }
  if ("grantID" in cmd) {
    const original = (
      await ctx.query(sql`SELECT id FROM finance_grants WHERE id=${cmd.grantID}
     AND ${staff ? sql`binding_id=${member?.binding}` : sql`customer_id=${target} AND case_id=${cmd.caseID}`}`)
    ).rows[0];
    if (!original) return fail(404);
    const prior = await verifyGrant(ctx, cmd.grantID);
    if (prior.team !== actor.team || prior.provider !== actor.provider) return fail(404);
    if (prior.cmd.action === "grant-staff") caseID = prior.cmd.scopeCaseID;
    else if (prior.cmd.action !== "grant-customer") return fail(404);
  }
  if (!staff) {
    if (actor.provider !== null) return fail(404);
    caseID = cmd.caseID;
    sources = await currentCaseViewSources(ctx.p, target, cmd.caseID, ctx.req);
  }
  if (caseID !== null) revision = (await service(ctx, caseID, actor.team)).revision;
  return { actor, member, caseID, sources, revision };
}

async function active(ctx: Context, where: ReturnType<typeof sql>, sources?: number[]) {
  const { rows } = await ctx.query(sql`SELECT g.id FROM finance_grants g WHERE ${where}
    AND NOT EXISTS(SELECT 1 FROM finance_grants r WHERE r.revokes=g.id) ORDER BY g.id DESC`);
  for (const row of rows) {
    const grant = await verifyGrant(ctx, Number(row.id));
    if (grant.active && (!sources || grant.sources.some((id) => sources.includes(id))))
      return grant;
  }
  return fail(403);
}

// Restrict the registration lookup before disclosing any object or version conflict.
// Zero represents the company. Provider IDs are always positive.
export async function reviewPayees(
  ctx: Context,
  user: CrmActor,
  teamID: number,
  caseID: number,
  capability:
    | "read-evidence"
    | "allocate"
    | "transfer"
    | "reconcile"
    | "verify-payment"
    | "request-correction"
    | "review-correction" = "verify-payment",
) {
  await assertFinanceOwner(ctx);
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  if (!isFinance(actor) || relationID(actor.team) !== teamID) return fail(404);
  const ids = await staffPayees(ctx, Number(actor.id), teamID, caseID, capability);
  if (!ids.length) return fail(404);
  return ids;
}

export async function staffPayees(
  ctx: Context,
  staffID: number,
  teamID: number,
  caseID: number,
  capability: StaffScope["capability"],
) {
  await assertFinanceOwner(ctx);
  const member = await roster(ctx, staffID);
  if (!member?.binding || member.team_id !== teamID) return fail(404);
  const { rows } = await ctx.query(sql`SELECT g.id FROM finance_grants g
    WHERE g.binding_id=${member.binding} AND g.case_id=${caseID} AND g.team_id=${teamID}
    AND g.command->>'action'='grant-staff' AND g.command->>'capability'=${capability}
    AND NOT EXISTS(SELECT 1 FROM finance_grants r WHERE r.revokes=g.id)`);
  const ids = new Set<number>();
  for (const row of rows) {
    const grant = await verifyGrant(ctx, Number(row.id));
    if (grant.active) ids.add(Number(grant.provider ?? 0));
  }
  return [...ids];
}

// Internal callers supply the source staff ID from the locked fact, never from a client field.
export async function requireStaffGrant(
  ctx: Context,
  user: CrmActor,
  scope: StaffScope,
  sourceStaffID?: number,
) {
  const actor = await currentFinanceActor(ctx, user);
  await requireBoundGrant(ctx, Number(actor.id), scope, sourceStaffID);
  return actor;
}

// Recheck a previously signed approval without impersonating the approver or opening a session.
export async function requireBoundGrant(
  ctx: Context,
  staffID: number,
  scope: StaffScope,
  sourceStaffID?: number,
) {
  await assertFinanceOwner(ctx);
  const member = await roster(ctx, staffID);
  if (!member?.binding || member.team_id !== scope.teamID) return fail(404);
  const review = ["verify-payment", "review-correction", "approve-terms"].includes(
    scope.capability,
  );
  if (review && !sourceStaffID) return fail(403);
  if (
    sourceStaffID !== undefined &&
    member.person_id === (await financePersonID(ctx, sourceStaffID))
  )
    return fail(403);
  await service(ctx, scope.caseID, scope.teamID);
  const provider = scope.payee.kind === "company" ? null : scope.payee.id;
  return active(
    ctx,
    sql`g.binding_id=${member.binding} AND g.case_id=${scope.caseID} AND g.team_id=${scope.teamID}
    AND g.provider_id IS NOT DISTINCT FROM ${provider} AND g.command->>'action'='grant-staff'
    AND g.command->>'capability'=${scope.capability}`,
  );
}

export async function requireCustomerGrant(
  ctx: Context,
  principal: QuoteV3CustomerPrincipal,
  caseID: number,
  capability: CustomerAction,
) {
  await assertFinanceOwner(ctx);
  const customer = await currentQuoteV3Customer(ctx.p, principal, ctx.req);
  await customerGrant(ctx, customer.id, caseID, capability);
  return customer;
}

export async function customerGrant(
  ctx: Context,
  customerID: number,
  caseID: number,
  capability: CustomerAction,
) {
  await assertFinanceOwner(ctx);
  const sources = await currentCaseViewSources(ctx.p, customerID, caseID, ctx.req);
  const { team } = await service(ctx, caseID);
  const grant = await active(
    ctx,
    sql`g.customer_id=${customerID} AND g.case_id=${caseID} AND g.team_id=${team}
    AND g.command->>'action'='grant-customer' AND g.command->>'capability'=${capability}`,
    sources,
  );
  return { id: grant.result.objectID, sources };
}

export async function appendGrant(
  ctx: Context,
  cmd: GrantCommand,
  scope: Awaited<ReturnType<typeof authorizeGrant>>,
) {
  const { actor, member, caseID, sources, revision } = scope;
  let binding = member?.binding ? Number(member.binding) : null;
  const customer = "targetCustomerID" in cmd ? cmd.targetCustomerID : null;
  if ("expectedCaseRevision" in cmd && cmd.expectedCaseRevision !== revision) return fail(409);
  if (
    "startsAt" in cmd &&
    !(await ctx.query(sql`SELECT 1 WHERE ${cmd.expiresAt}::timestamptz>clock_timestamp()`)).rows
      .length
  )
    return fail(409);
  if (cmd.action === "bind-person") {
    if (cmd.grantRevision !== 0 || binding) return fail(409);
    binding = Number(
      (
        await ctx.query(sql`INSERT INTO finance_staff_bindings(staff_id,person_id,roster_ref,bound_by_id)
     VALUES(${cmd.targetStaffID},${cmd.personID},${cmd.rosterRef},${actor.id}) RETURNING id`)
      ).rows[0].id,
    );
  } else {
    const { rows } =
      await ctx.query(sql`SELECT coalesce(max(revision),0) AS version FROM finance_grants WHERE case_id IS NOT NULL
     AND ${customer ? sql`customer_id=${customer} AND case_id=${caseID}` : sql`binding_id=${binding}`}`);
    if (Number(rows[0].version) !== cmd.grantRevision) return fail(409);
    if (
      "grantID" in cmd &&
      (await ctx.query(sql`SELECT 1 FROM finance_grants WHERE revokes=${cmd.grantID}`)).rows.length
    )
      return fail(409);
    // Changing the operation key must not leave a second live copy after revocation.
    if ("startsAt" in cmd) {
      const target = customer
        ? sql`g.customer_id=${customer} AND g.view_sources && ${"{" + sources.join(",") + "}"}::integer[]`
        : sql`g.binding_id=${binding}`;
      const overlap =
        await ctx.query(sql`SELECT 1 FROM finance_grants g WHERE ${target} AND g.case_id=${caseID}
        AND g.team_id=${actor.team} AND g.provider_id IS NOT DISTINCT FROM ${actor.provider}
        AND g.command->>'capability'=${cmd.capability} AND NOT EXISTS(SELECT 1 FROM finance_grants r WHERE r.revokes=g.id)
        AND (g.command->>'startsAt')::timestamptz < ${cmd.expiresAt}::timestamptz
        AND (g.command->>'expiresAt')::timestamptz > greatest(clock_timestamp(),${cmd.startsAt}::timestamptz) LIMIT 1`);
      if (overlap.rows.length) return fail(409);
    }
    if (cmd.action === "grant-staff") {
      const target = await ctx.p.findByID({
        collection: "staff",
        id: cmd.targetStaffID,
        depth: 0,
        req: ctx.req,
      });
      if (!eligibleForGrant(target, cmd.capability)) return fail(403);
    }
  }
  const { rows } =
    await ctx.query(sql`INSERT INTO finance_grants(actor_id,team_id,binding_id,customer_id,case_id,provider_id,
   view_sources,command,revision,revokes) VALUES(${actor.id},${actor.team},${binding},${customer},${caseID},${actor.provider},
   ${"{" + sources.join(",") + "}"}::integer[],${JSON.stringify(cmd)}::jsonb,${cmd.grantRevision + 1},${"grantID" in cmd ? cmd.grantID : null}) RETURNING id`);
  return Number(rows[0].id);
}
