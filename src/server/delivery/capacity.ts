import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { isAdmin } from "../../cms/access";
import type { CrmActor } from "../crm/access";
import { resourceWrite, verifyResourceRecord, type ResourceContext } from "./resource-transaction";
import { capacityInput, id, parse, resourceFail as fail } from "./resource-contract";

export async function dbTime({ query }: Pick<ResourceContext, "query">) {
  const row = (
    await query(sql`SELECT floor(extract(epoch FROM clock_timestamp())*1000)::bigint AS ms`)
  ).rows[0];
  return new Date(Number(row.ms)).toISOString();
}
export async function registerCapacity(p: Payload, user: CrmActor, raw: unknown) {
  const cmd = parse(capacityInput, raw);
  return resourceWrite(p, user, "capacity", cmd, async (ctx) => {
    const { query, actor } = ctx;
    const staff = cmd.subjectType === "staff";
    if (cmd.startsAt >= cmd.endsAt || (staff && cmd.capacity !== 1)) return fail();
    const subject = staff
      ? sql`SELECT id FROM staff WHERE active AND`
      : sql`SELECT id FROM providers WHERE status IN ('verified','contracted') AND`;
    if (
      !(await query(sql`${subject} team_id=${cmd.teamID} AND id=${cmd.subjectID} FOR SHARE`)).rows
        .length
    )
      return fail(404);
    for (const capability of cmd.requiredFor) {
      const row = (
        await query(sql`SELECT team_id FROM provider_capabilities WHERE id=${capability}`)
      ).rows[0];
      if (!row || (!isAdmin(actor) && row.team_id !== cmd.teamID)) return fail(403);
    }
    const field = staff ? sql`staff_id` : sql`provider_id`;
    const existing = (
      await query(
        sql`SELECT id,team_id,name FROM delivery_resource_pools WHERE ${field}=${cmd.subjectID} FOR UPDATE`,
      )
    ).rows[0];
    if (existing && (existing.team_id !== cmd.teamID || existing.name !== cmd.poolName))
      return fail();
    const pool = existing
      ? id(existing.id)
      : id(
          (
            await query(sql`
      INSERT INTO delivery_resource_pools(team_id,${field},name)
        VALUES(${cmd.teamID},${cmd.subjectID},${cmd.poolName}) RETURNING id`)
          ).rows[0].id,
        );
    if (
      cmd.endsAt <= (await dbTime(ctx)) ||
      (
        await query(sql`SELECT 1 FROM delivery_capacity_windows
      WHERE pool_id=${pool} AND starts_at<${cmd.endsAt} AND ends_at>${cmd.startsAt}`)
      ).rows.length
    )
      return fail();
    const window =
      await query(sql`INSERT INTO delivery_capacity_windows(pool_id,starts_at,ends_at,capacity,evidence)
      VALUES(${pool},${cmd.startsAt},${cmd.endsAt},${cmd.capacity},${cmd.evidence}) RETURNING id`);
    for (const capability of cmd.requiredFor)
      await query(sql`INSERT INTO delivery_resource_requirements(pool_id,capability_id)
        VALUES(${pool},${capability}) ON CONFLICT DO NOTHING`);
    return { id: id(window.rows[0].id), result: { revision: 1, status: "registered" } };
  });
}

export type Subject = {
  kind: "staff" | "provider";
  id: number;
  team: number;
  capabilityID: number;
};
export async function lockPools(
  ctx: ResourceContext,
  subject: Subject,
  startsAt: string,
  endsAt: string,
) {
  const { query } = ctx;
  const column = subject.kind === "staff" ? sql`p.staff_id` : sql`p.provider_id`;
  const pools = (
    await query(sql`
    SELECT p.id,p.team_id,p.staff_id,p.provider_id,(${column}=${subject.id} AND p.team_id=${subject.team}) AS principal
    FROM delivery_resource_pools p WHERE (${column}=${subject.id} AND p.team_id=${subject.team})
      OR EXISTS(SELECT 1 FROM delivery_resource_requirements r WHERE r.capability_id=${subject.capabilityID} AND r.pool_id=p.id)
    ORDER BY p.id ${ctx.readOnly ? sql`` : sql`FOR UPDATE OF p`}`)
  ).rows;
  if (!pools.some((row) => row.principal === true)) return fail();
  const windows = [];
  for (const pool of pools) {
    const entity = pool.staff_id
      ? sql`SELECT id FROM staff WHERE active AND id=${pool.staff_id}`
      : sql`SELECT id FROM providers WHERE status IN ('verified','contracted') AND id=${pool.provider_id}`;
    if (
      !(
        await query(
          sql`${entity} AND team_id=${pool.team_id} ${ctx.readOnly ? sql`` : sql`FOR SHARE`}`,
        )
      ).rows.length
    )
      return fail();
    const rows = (
      await query(sql`SELECT id,capacity FROM delivery_capacity_windows
      WHERE pool_id=${pool.id} AND starts_at<=${startsAt} AND ends_at>=${endsAt} ORDER BY id ${ctx.readOnly ? sql`` : sql`FOR UPDATE`}`)
    ).rows;
    if (rows.length !== 1) return fail();
    await verifyResourceRecord(ctx, { window: id(rows[0].id) });
    windows.push({ poolID: id(pool.id), windowID: id(rows[0].id), capacity: id(rows[0].capacity) });
  }
  return windows;
}

// Count the peak concurrent seats, not the number of reservations intersecting the request.
export async function checkCapacity(
  { query }: ResourceContext,
  windows: Awaited<ReturnType<typeof lockPools>>,
  startsAt: string,
  endsAt: string,
  now: string,
  reservationID: number | null,
) {
  if (reservationID !== null) {
    const slots = (
      await query(
        sql`SELECT window_id FROM delivery_resource_slots WHERE reservation_id=${reservationID}`,
      )
    ).rows;
    if (
      slots.length !== windows.length ||
      windows.some((w) => !slots.some((s) => s.window_id === w.windowID))
    )
      return fail();
  }
  for (const window of windows) {
    const row = (
      await query(sql`
      WITH spans AS (
        SELECT greatest(starts_at,${startsAt}::timestamptz) lo,least(ends_at,${endsAt}::timestamptz) hi
        FROM delivery_resource_usage WHERE pool_id=${window.poolID} AND reservation_id IS DISTINCT FROM ${reservationID}::integer
          AND starts_at<${endsAt} AND ends_at>${startsAt} AND starts_at<ends_at
          AND (phase<>'reserved' OR expires_at>${now})
      ), changes AS (SELECT lo t,1 delta FROM spans UNION ALL SELECT hi,-1 FROM spans),
      seats AS (SELECT sum(sum(delta)) OVER (ORDER BY t) n FROM changes GROUP BY t)
      SELECT coalesce(max(n),0)::int peak FROM seats`)
    ).rows[0];
    if (Number(row.peak) >= window.capacity) return fail();
  }
}
