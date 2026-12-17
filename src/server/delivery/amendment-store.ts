import { createHmac } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { isAdmin, isManager } from "../../cms/access";
import type { CrmActor } from "../crm/access";
import { requireAccessTarget } from "../customer/access-auth";
import { resourceContext, type DeliveryContext } from "./resource-transaction";
import { decisionWrite as writeWithReceipt } from "./decision-transaction";
import { dbTime } from "./capacity";
import { resourceFail as fail, id } from "./resource-contract";
import type { Command } from "./amendment-contract";
import type { AmendmentMaterial } from "./amendment-material";

export async function amendmentContext(
  p: Payload,
  user: CrmActor,
  req: PayloadRequest,
  caseID: number,
  readOnly: boolean,
) {
  const ctx = await resourceContext(p, req, user, readOnly);
  const target = { kind: "service-case" as const, id: id(caseID) };
  await requireAccessTarget(p, ctx.actor, target, req);
  if (!readOnly)
    await ctx.query(
      sql`SELECT c.id FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id WHERE c.id=${caseID} FOR UPDATE OF c,i`,
    );
  const { teamID } = await requireAccessTarget(p, ctx.actor, target, req);
  return { ...ctx, teamID };
}
export type AmendmentContext = Awaited<ReturnType<typeof amendmentContext>>;
type Entry = {
  cmd: Command;
  at: string;
  teamID: number;
  prior: string | null;
  material?: AmendmentMaterial;
};
function sign(p: Payload, row: Record<string, unknown>) {
  return createHmac("sha256", p.secret)
    .update(
      JSON.stringify([
        "delivery-amendment-event-v1",
        row.id,
        row.amendment_id,
        row.service_case_id,
        row.batch_id,
        row.quote_id,
        row.staff_id,
        row.revision,
        row.status,
        row.operation_key,
        row.previous_fingerprint,
        row.fingerprint,
        row.record,
      ]),
    )
    .digest("hex");
}
type EvidenceContext = DeliveryContext & { teamID: number };
function verified(ctx: EvidenceContext, row: Record<string, unknown>) {
  if (sign(ctx.p, row) !== row.signature) return fail(503);
  const entry = JSON.parse(String(row.record)) as Entry;
  if (entry.teamID !== ctx.teamID) return fail(404);
  return entry;
}
export async function history(ctx: EvidenceContext, caseID: number, amendmentID: number) {
  const { rows } = await ctx.query(sql`SELECT * FROM delivery_amendment_events
 WHERE service_case_id=${caseID} AND amendment_id=${amendmentID} ORDER BY revision`);
  if (!rows.length) return fail(404);
  const entries = rows.map((row, i) => {
    const entry = verified(ctx, row);
    if (entry.prior !== (rows[i - 1]?.signature ?? null) || row.revision !== i + 1)
      return fail(503);
    return entry;
  });
  const draft = entries[0];
  const material = draft.material;
  if (!material || draft.cmd.action !== "draft") return fail(503);
  const last = rows.at(-1)!;
  return {
    material,
    draft: draft.cmd,
    revision: id(last.revision),
    status: String(last.status),
    prior: String(last.signature),
    entries,
  };
}

export async function writeAmendment(
  p: Payload,
  user: CrmActor,
  cmd: Command,
  prepare: (
    ctx: AmendmentContext,
    amendmentID: number,
  ) => Promise<{ material: AmendmentMaterial; prior: string | null }>,
) {
  const authorize = async (req: PayloadRequest, readOnly: boolean) => {
    const ctx = await amendmentContext(p, user, req, cmd.caseID, readOnly);
    if (ctx.actor.id !== cmd.expectedActorID) return fail(403);
    if (
      cmd.action === "review" &&
      (!isManager(ctx.actor) || (cmd.selfReview && !isAdmin(ctx.actor)))
    )
      return fail(403);
    if (
      cmd.action === "draft" &&
      !isManager(ctx.actor) &&
      Array.isArray(cmd.quote.lines) &&
      cmd.quote.lines.some(
        (line: unknown) =>
          line !== null && typeof line === "object" && Object.hasOwn(line, "costVersionID"),
      )
    )
      return fail(403);
    return ctx;
  };
  const receipt = async (ctx: AmendmentContext) => {
    // C08 and C09 staff actions share the same protocol and the same transaction locks.
    if (
      (
        await ctx.query(
          sql`SELECT 1 FROM delivery_amendment_actions WHERE staff_id=${ctx.actor.id} AND operation_key=${cmd.operationKey}`,
        )
      ).rows.length
    )
      return fail();
    const row = (
      await ctx.query(
        sql`SELECT * FROM delivery_amendment_events WHERE staff_id=${ctx.actor.id} AND operation_key=${cmd.operationKey}`,
      )
    ).rows[0];
    if (!row) return null;
    if (!isDeepStrictEqual(verified(ctx, row).cmd, cmd)) return fail();
    await history(ctx, cmd.caseID, id(row.amendment_id));
    return {
      caseID: cmd.caseID,
      amendmentID: id(row.amendment_id),
      revision: id(row.revision),
      status: String(row.status),
      fingerprint: String(row.fingerprint),
    };
  };
  return writeWithReceipt(p, authorize, receipt, async (ctx) => {
    const eventID = id(
      (await ctx.query(sql`SELECT nextval('delivery_amendment_events_id_seq')::int id`)).rows[0].id,
    );
    const amendmentID = cmd.action === "draft" ? eventID : cmd.amendmentID;
    const { material, prior } = await prepare(ctx, amendmentID);
    const revision = cmd.action === "draft" ? 1 : cmd.expectedRevision + 1;
    const status =
      cmd.action === "review" ? cmd.decision : cmd.action === "draft" ? "draft" : "pending";
    const record = JSON.stringify({
      cmd,
      at: await dbTime(ctx),
      teamID: ctx.teamID,
      prior,
      ...(cmd.action === "draft" ? { material } : {}),
    });
    const signature = sign(p, {
      id: eventID,
      amendment_id: amendmentID,
      service_case_id: cmd.caseID,
      batch_id: material.batchID,
      quote_id: cmd.quoteID,
      staff_id: ctx.actor.id,
      revision,
      status,
      operation_key: cmd.operationKey,
      previous_fingerprint: cmd.previousFingerprint,
      fingerprint: material.fingerprint,
      record,
    });
    await ctx.query(sql`INSERT INTO delivery_amendment_events
    (id,amendment_id,service_case_id,batch_id,quote_id,staff_id,revision,status,operation_key,previous_fingerprint,fingerprint,record,signature)
    VALUES(${eventID},${amendmentID},${cmd.caseID},${material.batchID},${cmd.quoteID},${ctx.actor.id},${revision},${status},${cmd.operationKey},
      ${cmd.previousFingerprint},${material.fingerprint},${record},${signature})`);
  });
}
