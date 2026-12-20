import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { isFinance } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { quoteV3UUID } from "../../lib/quote-v3-contract";
import { authenticateNativeStaff, recheckNativeStaff, type CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { assertFinanceOwner } from "./storage";

function requireFinance(actor: CrmActor) {
  if (actor.active !== true || !isFinance(actor)) throw new CrmError("需要现职财务岗位", 403);
}

// Login establishes identity only. A finance role grants neither CRM access nor a funding action.
export async function authenticateFinance(p: Payload, headers: Headers): Promise<CrmActor> {
  const user = await authenticateNativeStaff(p, headers);
  requireFinance(user);
  return user;
}

// Private to the server. Never attach a roster identifier to a staff document or public receipt.
export async function financePersonID(ctx: DeliveryContext, staffID: number): Promise<string> {
  await assertFinanceOwner(ctx);
  const { rows } = await ctx.query(
    sql`SELECT person_id FROM public.finance_staff_bindings WHERE staff_id=${staffID}`,
  );
  if (rows.length !== 1) throw new CrmError("人员身份尚未核实", 403);
  return quoteV3UUID(rows[0].person_id);
}

export async function currentFinanceActor(ctx: DeliveryContext, user: CrmActor): Promise<CrmActor> {
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  requireFinance(actor);
  await financePersonID(ctx, actor.id);
  return actor;
}
