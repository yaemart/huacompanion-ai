import { sql } from "@payloadcms/db-postgres";
import { isManager, relationID } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { code } from "../../lib/operating/cost-coverage";
import { choice, integer, record, shape, uuid, invalid } from "../../lib/quote-v3-fields";
import { recheckNativeStaff } from "../crm/access";
import { financeStorage } from "../finance/storage";
import { withOperatingScope, type Action } from "./access";
import { checkAccessSchema } from "./access-schema";
import { checkCost } from "./cost-schema";
import { checkOperatingVersion } from "./schema";
import type { Context, Tx } from "./store";

const id = integer(2147483647);
const kind = choice(["record-expense", "detail"] as const);
const period = shape({
  kind,
  version: id,
  channel: code,
  month: (v: unknown) =>
    typeof v === "string" && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(v) ? v : invalid(),
});
const order = shape({ kind, version: id, caseID: id, clientID: id, payerRef: uuid });
export type CostScope = Action | ReturnType<typeof period>;
export const unavailable = () => new CrmError("费用范围不可用", 404);
const denied = () => new CrmError("缺少费用操作权限", 403);

export function costAccess(v: unknown): CostScope {
  return "caseID" in record(v) ? order(v) : period(v);
}

// Period expenses belong to a channel and month, never a placeholder order.
// Limit this separate, explicitly provisioned path to managers.
async function requirePeriod(tx: Tx, ctx: Context, a: ReturnType<typeof period>) {
  await checkOperatingVersion(tx, !tx.readOnly);
  await checkAccessSchema(tx);
  await checkCost(tx);
  const actor = await recheckNativeStaff(ctx.p, ctx.user, tx.req);
  if (!isManager(actor) || actor.id !== tx.actorID || relationID(actor.team) !== tx.teamID)
    throw denied();
  const granted = await tx.query(sql`SELECT FROM operating_cost.period_grants g
 JOIN public.finance_roster r ON r.team_id=g.team_id AND r.staff_id=g.staff_id AND r.provider_id IS NULL
 JOIN public.finance_staff_bindings b ON b.person_id=r.person_id AND b.staff_id=r.staff_id AND b.roster_ref=r.roster_ref
 WHERE g.id=${a.version} AND g.team_id=${tx.teamID} AND g.staff_id=${tx.actorID}
 AND g.channel=${a.channel} AND g.month=${a.month} AND g.action=${a.kind}
 ${tx.readOnly ? sql`` : sql`FOR UPDATE OF g`}`);
  if (!granted.rows.length) throw unavailable();
  const revoked = await tx.query(
    sql`SELECT FROM operating_cost.withdrawals WHERE grant_id=${a.version}`,
  );
  if (revoked.rows.length) throw unavailable();
}

export async function withCostScope<T>(
  ctx: Context,
  raw: CostScope,
  operation: "record-expense" | "detail",
  run: (tx: Tx, scope: string) => Promise<T>,
) {
  let access: CostScope;
  try {
    access = costAccess(raw);
  } catch {
    throw denied();
  }
  if (access.kind !== operation) throw denied();
  if ("caseID" in access) {
    return withOperatingScope(ctx, access, async (tx, s) => {
      await checkCost(tx);
      return run(
        tx,
        JSON.stringify({ caseID: s.caseID, clientID: s.clientID, payerRef: s.payerRef }),
      );
    });
  }
  const bound = Object.freeze({ ...ctx });
  const readOnly = operation === "detail";
  if (bound.readOnly && !readOnly) throw denied();
  return financeStorage(bound.p, readOnly, async (db) => {
    const actor = await recheckNativeStaff(bound.p, bound.user, db.req);
    const tx = { ...db, actorID: Number(actor.id), teamID: Number(relationID(actor.team)) };
    await requirePeriod(tx, bound, access);
    const result = await run(
      tx,
      JSON.stringify({ kind: "channel-period", channel: access.channel, month: access.month }),
    );
    await requirePeriod(tx, bound, access);
    return result;
  });
}
