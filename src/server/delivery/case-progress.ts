import { effectiveContract } from "./effective-contract";
import { nativeDecisions } from "./decision-evidence";
import { createHash, createHmac } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { isManager } from "../../cms/access";
import {
  quoteV3Literal,
  quoteV3Digest,
  quoteV3Integer,
  quoteV3Shape,
  quoteV3Text,
  quoteV3UUID,
  validateQuoteV3Stored,
} from "../../lib/quote-v3-contract";
import { QuoteV3CommitUnknown } from "../business/quote-v3-transaction";
import type { CrmActor } from "../crm/access";
import { requireAccessTarget } from "../customer/access-auth";
import { dbTime } from "./capacity";
import { deliveryEvidence } from "./pending-evidence";
import { workHistory } from "./execution";
import { activeDeliveryStage, arrangementInTransaction } from "./resources";
import {
  resourceContext,
  type ResourceContext,
  type DeliveryContext,
} from "./resource-transaction";
import { id, parse, resourceFail as fail } from "./resource-contract";
import { deliveryWrite, readDeliveryTransaction, DeliveryCommitUnknown } from "./transaction";

type Decision = {
  kind: "accept" | "cancel" | "dispute" | "continue";
  revision: number;
  accepted: number;
  cancelled: number;
  reason?: string;
  contact?: string;
};
type Balance = {
  revision: number;
  status: string;
  total: number;
  done: number;
  remaining: number;
  decision?: Decision;
};
// A decision changes what the viewer sees. Keep the underlying execution facts for
// reconciliation, so a decision can never turn an unfinished action into a delivered one.
export function decisionStatus({ status, total, done, remaining, revision, decision: d }: Balance) {
  if (!d) return status;
  // Resolving a partial dispute permits re-planning, never acceptance or immediate start.
  if (d.kind === "continue" && d.revision <= revision) return status;
  if (d.revision !== revision) return fail(503);
  if (d.kind === "dispute") return "disputed";
  if (
    status === "disputed" ||
    ![total, done, remaining].every(Number.isSafeInteger) ||
    done < 0 ||
    remaining < 0 ||
    total < 1 ||
    done + remaining !== total ||
    d.accepted !== done ||
    d.cancelled !== remaining
  )
    return fail(503);
  if (d.kind === "accept" && status === "delivered" && remaining === 0) return "accepted";
  if (
    d.kind === "cancel" &&
    remaining > 0 &&
    d.reason?.trim() &&
    d.contact?.trim() &&
    ["pending", "paused"].includes(status)
  )
    return "cancelled";
  return fail(503);
}
export function settleItems(items: Balance[], aftercare: string) {
  if (!items.length || !aftercare.trim()) return null;
  for (const item of items) {
    if (!item.decision || item.decision.kind === "continue") return null;
    try {
      if (!["accepted", "cancelled"].includes(decisionStatus(item))) return null;
    } catch {
      return null;
    }
  }
  return items.every((i) => i.done === 0) ? ("cancelled" as const) : ("completed" as const);
}

const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex");
const closeInput = quoteV3Shape({
  protocol: quoteV3Literal("delivery-close-v1"),
  expectedActorID: id,
  operationKey: quoteV3UUID,
  caseID: id,
  expectedCaseRevision: quoteV3Integer(),
  quoteID: id,
  quoteRevision: quoteV3Integer(),
  contractFingerprint: quoteV3Digest,
  progressDigest: quoteV3Digest,
  aftercare: quoteV3Text(2000),
});
type Close = ReturnType<typeof closeInput>;
function sign(p: Payload, row: Record<string, unknown>) {
  return createHmac("sha256", p.secret)
    .update(
      JSON.stringify([
        "delivery-close-v1",
        row.service_case_id,
        row.batch_id,
        row.staff_id,
        row.operation_key,
        row.stage,
        row.aftercare,
        row.digest,
        row.progress_digest,
        new Date(row.recorded_at as string).toISOString(),
      ]),
    )
    .digest("hex");
}
export async function closure(ctx: DeliveryContext, caseID: number, cmd?: Close) {
  const filter = cmd
    ? sql`staff_id=${cmd.expectedActorID} AND operation_key=${cmd.operationKey}`
    : sql`service_case_id=${caseID}`;
  const row = (await ctx.query(sql`SELECT * FROM delivery_closures WHERE ${filter}`)).rows[0];
  if (!row) return null;
  if (row.signature !== sign(ctx.p, row)) return fail(503);
  if (cmd && (row.service_case_id !== caseID || row.digest !== hash(cmd))) return fail();
  return { caseID, stage: String(row.stage) };
}
export function deliveryStage<T extends { status: string }>(
  parent: Parameters<typeof activeDeliveryStage>[0],
  closed: { stage: string } | null,
  started: boolean,
  items: T[],
) {
  const historical = !activeDeliveryStage(parent);
  const readOnly = historical || Boolean(closed);
  const activeStage = started
    ? "in-service"
    : items.some((i) => i.status === "ready")
      ? "scheduled"
      : "accepted";
  const stage = closed?.stage ?? (historical ? parent : activeStage);

  return { stage, readOnly };
}
export async function deliveryClosed(ctx: DeliveryContext, caseID: number) {
  return Boolean(await closure(ctx, caseID));
}
async function access(ctx: ResourceContext, caseID: number) {
  await requireAccessTarget(ctx.p, ctx.actor, { kind: "service-case", id: id(caseID) }, ctx.req);
}
export async function progress(ctx: ResourceContext, user: CrmActor, caseID: number) {
  const { p, req, query } = ctx;
  const c = await p.findByID({ collection: "service-cases", id: caseID, req, depth: 0 });
  const origin = (await deliveryEvidence(p, req, [c])).sources.get(caseID);
  if (!origin?.existing || origin.quote.reviewStatus !== "approved") return fail(503);
  const q = validateQuoteV3Stored(origin.quote);
  const effective = await effectiveContract(ctx, q);
  const rows = (
    await query(
      sql`SELECT id,line_id FROM delivery_items WHERE service_case_id=${caseID} ORDER BY id ${ctx.readOnly ? sql`` : sql`FOR UPDATE`}`,
    )
  ).rows;
  const items = [];
  const decisions = await nativeDecisions(ctx, caseID);
  const balances: Balance[] = [];
  let started = false;
  for (const row of rows) {
    const itemID = id(row.id);
    const line = effective.lines.get(itemID);
    if (!line) return fail(503);
    const state = await arrangementInTransaction(ctx, user, caseID, itemID);
    const { startedAt, ...work } = await workHistory(ctx, itemID, line);
    if (startedAt) started = true;
    const balance = {
      ...state,
      ...work,
      decision: effective.archived.get(itemID) ?? decisions.get(itemID),
    };
    balances.push(balance);
    const status = effective.paused.has(itemID) ? "paused" : decisionStatus(balance);
    items.push({
      itemID,
      decisionRevision: decisions.get(itemID)?.sequence ?? 0,
      lineId: line.lineId,
      label: line.label,
      ...state,
      ...(effective.paused.has(itemID) ? { pauseAction: undefined, amendmentPending: true } : {}),
      ...(effective.archived.has(itemID) ? { pauseAction: undefined, archived: true } : {}),
      ...work,
      status,
    });
  }
  const closed = await closure(ctx, caseID);
  const { stage, readOnly } = deliveryStage(c.stage, closed, started, items);
  const source = {
    caseID,
    caseRevision: c.revision,
    quoteID: q.id,
    quoteRevision: q.revision,
    contractFingerprint: q.contractFingerprint,
    effectiveFingerprint: effective.fingerprint,
  };
  const progressDigest = hash([source, c.stage, items]);
  return {
    batchID: origin.existing.batchID,
    balances,
    effective,
    view: { ...source, items, stage, readOnly, progressDigest },
  };
}
export function readCaseProgress(p: Payload, user: CrmActor, caseID: number) {
  return readDeliveryTransaction(p, async (req) => {
    const ctx = await resourceContext(p, req, user, true);
    await access(ctx, caseID);
    return (await progress(ctx, user, caseID)).view;
  });
}

export async function closeCase(p: Payload, user: CrmActor, raw: unknown) {
  const cmd = parse(closeInput, raw);
  const receipt = async (ctx: ResourceContext) => {
    if (ctx.actor.id !== cmd.expectedActorID) return fail(403);
    await access(ctx, cmd.caseID);
    return closure(ctx, cmd.caseID, cmd);
  };
  try {
    const replay = await deliveryWrite(p, async (req) => {
      const ctx = await resourceContext(p, req, user);
      const old = await receipt(ctx);
      if (old) return old;
      if (!isManager(ctx.actor)) return fail(403);
      await ctx.query(
        sql`SELECT c.id FROM service_cases c JOIN inquiries i ON c.inquiry_id=i.id WHERE c.id=${cmd.caseID} FOR UPDATE OF c,i`,
      );
      await access(ctx, cmd.caseID);
      const { batchID, view: v, balances } = await progress(ctx, user, cmd.caseID);
      if (
        v.progressDigest !== cmd.progressDigest ||
        v.caseRevision !== cmd.expectedCaseRevision ||
        v.quoteID !== cmd.quoteID ||
        v.quoteRevision !== cmd.quoteRevision ||
        v.contractFingerprint !== cmd.contractFingerprint ||
        v.readOnly
      )
        return fail();
      if (
        (
          await ctx.query(
            sql`SELECT 1 FROM delivery_amendment_slots WHERE service_case_id=${cmd.caseID}`,
          )
        ).rows.length
      )
        return fail();
      const stage = settleItems(balances, cmd.aftercare);
      if (!stage) return fail();
      const now = await dbTime(ctx);
      const digest = hash(cmd);
      const signature = sign(p, {
        service_case_id: cmd.caseID,
        batch_id: batchID,
        staff_id: ctx.actor.id,
        operation_key: cmd.operationKey,
        stage,
        aftercare: cmd.aftercare,
        digest,
        progress_digest: v.progressDigest,
        recorded_at: now,
      });
      await ctx.query(sql`INSERT INTO delivery_closures(service_case_id,batch_id,staff_id,operation_key,stage,aftercare,digest,progress_digest,signature,recorded_at)
     VALUES(${cmd.caseID},${batchID},${ctx.actor.id},${cmd.operationKey},${stage},${cmd.aftercare},${digest},${v.progressDigest},${signature},${now})`);
      return null;
    });
    if (replay) return replay;
  } catch (error) {
    if (!(error instanceof QuoteV3CommitUnknown)) throw error;
  }
  try {
    const result = await readDeliveryTransaction(p, async (req) =>
      receipt(await resourceContext(p, req, user, true)),
    );
    if (result) return result;
  } catch {
    // Only an authenticated, independently verified receipt settles an unknown commit.
  }
  throw new DeliveryCommitUnknown();
}
