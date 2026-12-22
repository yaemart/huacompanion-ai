import { sql } from "@payloadcms/db-postgres";
import type { CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { CrmError } from "../../lib/crm";
import { grantAdministrator } from "./grants";
import { verifyGrant } from "./receipts";
import { currentCaseViewSources } from "../customer/access-auth";

export async function allowed<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch (e) {
    if (e instanceof CrmError && (e.status === 403 || e.status === 404)) return undefined;
    throw e;
  }
}

export async function staffScope(
  ctx: DeliveryContext,
  user: CrmActor,
  caseID: number,
  teamID: number,
) {
  const admin = await allowed(() => grantAdministrator(ctx, user));
  if (!admin || admin.team !== teamID) return;
  const staff = await ctx.query(sql`SELECT b.staff_id, b.person_id, s.name, s.active,
 (SELECT coalesce(max(revision),0) FROM finance_grants WHERE binding_id=b.id AND case_id IS NOT NULL) revision
 FROM finance_staff_bindings b JOIN staff s ON s.id=b.staff_id JOIN finance_roster r ON r.staff_id=b.staff_id
 AND r.roster_ref=b.roster_ref AND r.person_id=b.person_id
 WHERE s.team_id=${teamID} AND r.team_id=${teamID} AND b.person_id<>${admin.person} ORDER BY s.name,b.staff_id`);
  const customers: { id: number; revision: number }[] = [];
  if (admin.provider === null) {
    const candidates = await ctx.query(sql`SELECT DISTINCT g.customer_id,
 (SELECT coalesce(max(revision),0) FROM finance_grants WHERE customer_id=g.customer_id AND case_id=${caseID}) revision
 FROM customer_business_grants g JOIN customer_grant_sources s ON s.grant_id=g.id
 WHERE g.target_kind='service-case' AND g.service_case_id=${caseID} AND g.capability='view' AND s.revoked_at IS NULL`);
    for (const row of candidates.rows) {
      const id = Number(row.customer_id);
      if (await allowed(() => currentCaseViewSources(ctx.p, id, caseID, ctx.req)))
        customers.push({ id, revision: Number(row.revision) });
    }
  }
  const grants =
    await ctx.query(sql`SELECT g.id FROM finance_grants g WHERE g.team_id=${teamID} AND g.case_id=${caseID}
 AND g.provider_id IS NOT DISTINCT FROM ${admin.provider} AND g.revokes IS NULL AND NOT EXISTS(SELECT 1 FROM finance_grants r WHERE r.revokes=g.id)`);
  const current: {
    id: number;
    staff: boolean;
    target: number;
    capability: string;
    expiresAt: string;
  }[] = [];
  for (const row of grants.rows) {
    const { cmd, readable } = await verifyGrant(ctx, Number(row.id));
    if (!readable || !(cmd.action === "grant-staff" || cmd.action === "grant-customer")) continue;
    const target = cmd.action === "grant-staff" ? cmd.targetStaffID : cmd.targetCustomerID;
    if (
      cmd.action === "grant-staff"
        ? !staff.rows.some((r) => r.staff_id === target)
        : !customers.some((c) => c.id === target)
    )
      continue;
    current.push({
      id: Number(row.id),
      staff: cmd.action === "grant-staff",
      target,
      capability: cmd.capability,
      expiresAt: cmd.expiresAt,
    });
  }
  return {
    provider: admin.provider,
    customers,
    current,
    staff: staff.rows.map((r) => ({
      id: Number(r.staff_id),
      name: String(r.name),
      personID: String(r.person_id),
      active: r.active === true,
      revision: Number(r.revision),
    })),
  };
}
