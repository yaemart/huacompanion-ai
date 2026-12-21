import { createHash, createHmac } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { isAdmin, isManager, relationID } from "../../cms/access";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { requireAccessTarget } from "../customer/access-auth";
import { executeSQL } from "../db-types";
import { QuoteV3CommitUnknown } from "../business/quote-v3-transaction";
import { deliveryWrite, readDeliveryTransaction, DeliveryCommitUnknown } from "./transaction";
import {
  resourceFail as fail,
  type CapacityInput,
  type ItemInput,
  type ResourceAction,
  type ResourceResult,
} from "./resource-contract";

export type ResourceContext = {
  readOnly: boolean;
  p: Payload;
  req: PayloadRequest;
  actor: CrmActor;
  query: (statement: ReturnType<typeof sql>) => ReturnType<typeof executeSQL>;
};
export type DeliveryContext = Omit<ResourceContext, "actor">;
export async function deliveryContext(
  p: Payload,
  req: PayloadRequest,
  readOnly = false,
): Promise<DeliveryContext> {
  const session = await req.transactionID!;
  const query = (statement: ReturnType<typeof sql>) => executeSQL(p, session, statement);
  await query(sql`SELECT pg_advisory_xact_lock_shared(726286)`);
  return { p, req, query, readOnly };
}
export async function resourceContext(
  p: Payload,
  req: PayloadRequest,
  user: CrmActor,
  readOnly = false,
) {
  const ctx = await deliveryContext(p, req, readOnly);
  return { ...ctx, actor: await currentNativeActor(p, user, req) };
}

async function authorize(ctx: ResourceContext, cmd: CapacityInput | ItemInput) {
  const { actor, p, req } = ctx;
  if (actor.id !== cmd.expectedActorID) return fail(403);
  if ("teamID" in cmd) {
    if (!isManager(actor) || (!isAdmin(actor) && relationID(actor.team) !== cmd.teamID))
      return fail(403);
  } else await requireAccessTarget(p, actor, { kind: "service-case", id: cmd.caseID }, req);
}

// Sign the stored facts, including every occupied window. Use database-canonical JSONB
// and epoch times so connection timezone and object insertion order cannot affect replay.
async function seal(ctx: DeliveryContext, event: Record<string, unknown>) {
  const { p, query } = ctx;
  const facts =
    event.action === "capacity"
      ? sql`SELECT jsonb_build_array(w.id,w.pool_id,w.capacity,w.evidence,extract(epoch FROM w.starts_at),
        extract(epoch FROM w.ends_at),to_jsonb(p))::text AS body FROM delivery_capacity_windows w
        JOIN delivery_resource_pools p ON p.id=w.pool_id WHERE w.id=${event.window_id}`
      : sql`SELECT jsonb_build_array(a.id,a.item_id,a.revision,a.reservation_id,a.phase,a.capability_id,a.details,
        extract(epoch FROM a.starts_at),extract(epoch FROM a.ends_at),extract(epoch FROM a.expires_at),
        extract(epoch FROM a.recorded_at),ARRAY(SELECT window_id FROM delivery_resource_slots
          WHERE reservation_id=a.reservation_id ORDER BY window_id))::text AS body
        FROM delivery_arrangements a WHERE a.id=${event.arrangement_id} AND a.item_id=${event.item_id}`;
  const value = (await query(facts)).rows[0]?.body;
  if (typeof value !== "string") return fail(503);
  return createHmac("sha256", p.secret)
    .update(
      JSON.stringify([
        "resource-v1",
        event.staff_id,
        event.operation_key,
        event.action,
        event.digest,
        event.result,
        value,
      ]),
    )
    .digest("hex");
}

export async function verifyResourceRecord(
  ctx: DeliveryContext,
  target: { window: number } | { arrangement: number },
) {
  const filter =
    "window" in target
      ? sql`window_id=${target.window}`
      : sql`arrangement_id=${target.arrangement}`;
  const row = (await ctx.query(sql`SELECT * FROM delivery_resource_events WHERE ${filter}`))
    .rows[0];
  if (!row || row.signature !== (await seal(ctx, row))) return fail(503);
}

export async function resourceWrite(
  p: Payload,
  user: CrmActor,
  action: ResourceAction,
  cmd: CapacityInput | ItemInput,
  write: (ctx: ResourceContext) => Promise<{ id: number; result: ResourceResult }>,
) {
  const digest = createHash("sha256")
    .update(JSON.stringify([action, cmd]))
    .digest("hex");
  async function receipt(ctx: ResourceContext): Promise<ResourceResult | null> {
    await authorize(ctx, cmd);
    const row = (
      await ctx.query(sql`SELECT * FROM delivery_resource_events
      WHERE staff_id=${cmd.expectedActorID} AND operation_key=${cmd.operationKey}`)
    ).rows[0];
    if (!row) return null;
    if (
      typeof row.result !== "string" ||
      typeof row.digest !== "string" ||
      row.signature !== (await seal(ctx, row))
    )
      return fail(503);
    if (row.digest !== digest) return fail();
    return JSON.parse(row.result);
  }
  let expected: string | undefined;
  try {
    const replay = await deliveryWrite(p, async (req) => {
      const ctx = await resourceContext(p, req, user);
      const prior = await receipt(ctx);
      if (prior) return prior;
      const { id, result } = await write(ctx);
      const text = JSON.stringify(result);
      const signature = await seal(ctx, {
        staff_id: cmd.expectedActorID,
        operation_key: cmd.operationKey,
        action,
        item_id: "itemID" in cmd ? cmd.itemID : null,
        arrangement_id: id,
        window_id: id,
        digest,
        result: text,
      });
      await ctx.query(sql`INSERT INTO delivery_resource_events
        (staff_id,operation_key,action,item_id,arrangement_id,window_id,digest,result,signature)
        VALUES (${cmd.expectedActorID},${cmd.operationKey},${action},${"itemID" in cmd ? cmd.itemID : null},
          ${action === "capacity" ? null : id},${action === "capacity" ? id : null},${digest},${text},${signature})`);
      // Slow inserts may cross the first unpaid deadline, reservation expiry or
      // booking end. Never allow a stale ledger authorization to commit.
      if (["confirm", "start", "work", "resume"].includes(action)) {
        const stale = await ctx.query(sql`SELECT 1 FROM delivery_arrangements a
          WHERE a.id=${id} AND (
            (${action}='confirm' AND clock_timestamp()>=a.expires_at)
            OR (a.details->'payment'->>'proofDigest' IS NOT NULL AND
              clock_timestamp()>=least((a.details->'payment'->>'validUntil')::timestamptz,
                CASE WHEN ${action} IN ('start','work') THEN a.ends_at END)))`);
        if (stale.rows.length) return fail();
      }
      expected = text;
      return null;
    });
    if (replay) return replay;
  } catch (error) {
    if (!(error instanceof QuoteV3CommitUnknown)) throw error;
  }
  try {
    const actual = await readDeliveryTransaction(p, async (req) =>
      receipt(await resourceContext(p, req, user, true)),
    );
    if (actual && (!expected || JSON.stringify(actual) === expected)) return actual;
  } catch {
    // The client must retain the original command until an authenticated read can resolve it.
  }
  throw new DeliveryCommitUnknown();
}
