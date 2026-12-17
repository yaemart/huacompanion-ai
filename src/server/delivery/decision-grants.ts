import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { isManager } from "../../cms/access";
import { parseAccessEvidence } from "../../lib/customer-access";
import {
  quoteV3Literal as literal,
  quoteV3Choice as choice,
  quoteV3Integer,
  quoteV3Shape as shape,
  quoteV3UUID,
  quoteV3Record,
} from "../../lib/quote-v3-contract";
import { catalogInstant } from "../../lib/quote-time";
import type { CrmActor } from "../crm/access";
import { requireAccessTarget } from "../customer/access-auth";
import { accessTrack } from "../customer/access-read";
import {
  resourceContext,
  type DeliveryContext,
  type ResourceContext,
} from "./resource-transaction";
import { resourceFail as fail, parse, id } from "./resource-contract";
import { dbTime } from "./capacity";
import { decisionSeal, decisionWrite } from "./decision-transaction";
import { readDeliveryTransaction } from "./transaction";

const common = {
  protocol: literal("delivery-decision-grant-v1"),
  caseID: id,
  customerID: id,
  expectedActorID: id,
  operationKey: quoteV3UUID,
  expectedRevision: quoteV3Integer(2147483646, 0),
};
const grant = shape({
  ...common,
  action: literal("grant"),
  expectedViewRevision: quoteV3Integer(),
  basis: choice(["self", "representative"] as const),
  evidence: parseAccessEvidence,
  validUntil: catalogInstant,
});
const revoke = shape({ ...common, action: literal("revoke"), reason: parseAccessEvidence });
function command(raw: unknown) {
  return quoteV3Record(raw).action === "grant" ? grant(raw) : revoke(raw);
}
type Subject = { caseID: number; customerID: number };

async function nativeView(ctx: DeliveryContext, { caseID, customerID }: Subject) {
  if ((await accessTrack(ctx.p, customerID, ctx.req)) !== "v1") return null;
  const row = (
    await ctx.query(sql`SELECT g.id,g.revision FROM customer_business_grants g
 WHERE g.customer_id=${customerID} AND g.service_case_id=${caseID} AND g.target_kind='service-case' AND g.capability='view'
 AND EXISTS (SELECT 1 FROM customer_grant_sources s WHERE s.grant_id=g.id AND s.revoked_at IS NULL AND s.kind IN ('independent','crm-link'))`)
  ).rows[0];
  return row ? { id: id(row.id), revision: Number(row.revision) } : null;
}
function signature(p: Payload, g: Record<string, unknown>) {
  return decisionSeal(p, "grant", [
    g.id,
    g.staff_id,
    g.customer_id,
    g.service_case_id,
    g.view_id,
    g.revision,
    g.operation_key,
    g.action,
    g.record,
  ]);
}
export function verifyGrant(p: Payload, g: Record<string, unknown>) {
  if (g.signature !== signature(p, g)) return fail(503);
  return JSON.parse(String(g.record)) as { cmd: ReturnType<typeof command>; at: string };
}
async function state(ctx: DeliveryContext, subject: Subject, recordedAt?: string) {
  const view = await nativeView(ctx, subject);
  const row = (
    await ctx.query(sql`SELECT g.*,l.revoked_at FROM delivery_decision_grants g LEFT JOIN delivery_grant_lapses l ON l.grant_id=g.id
 WHERE g.customer_id=${subject.customerID} AND g.service_case_id=${subject.caseID} ORDER BY revision DESC LIMIT 1`)
  ).rows[0];
  if (!row) return { revision: 0, view, active: null };
  const { cmd, at } = verifyGrant(ctx.p, row);
  const now = recordedAt ?? (await dbTime(ctx));
  const active =
    cmd.action === "grant" &&
    !row.revoked_at &&
    view?.id === row.view_id &&
    at <= now &&
    now < cmd.validUntil
      ? id(row.id)
      : null;
  return { revision: id(row.revision), view, active };
}
export async function currentDecisionGrant(
  ctx: DeliveryContext,
  subject: Subject,
  recordedAt?: string,
) {
  return (await state(ctx, subject, recordedAt)).active;
}
async function staffContext(
  p: Payload,
  user: CrmActor,
  req: PayloadRequest,
  subject: Subject,
  readOnly: boolean,
) {
  const ctx = await resourceContext(p, req, user, readOnly);
  const { actor, query } = ctx;
  if (!isManager(actor)) return fail(403);
  await requireAccessTarget(p, actor, { kind: "service-case", id: subject.caseID }, req);
  if (!readOnly) {
    await query(
      sql`SELECT c.id FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id WHERE c.id=${subject.caseID} FOR UPDATE OF c,i`,
    );
    await requireAccessTarget(p, actor, { kind: "service-case", id: subject.caseID }, req);
  }
  return ctx;
}
export async function readDecisionGrant(
  p: Payload,
  user: CrmActor,
  caseID: number,
  customerID: number,
) {
  const subject = { caseID: id(caseID), customerID: id(customerID) };
  return readDeliveryTransaction(p, async (req) => {
    const ctx = await staffContext(p, user, req, subject, true);
    const s = await state(ctx, subject);
    if (!s.view && !s.revision) return fail(404);
    return { revision: s.revision, viewRevision: s.view?.revision ?? null, active: !!s.active };
  });
}
export async function changeDecisionGrant(p: Payload, user: CrmActor, raw: unknown) {
  const cmd = parse(command, raw);
  const authorize = async (req: PayloadRequest, readOnly: boolean) => {
    const ctx = await staffContext(p, user, req, cmd, readOnly);
    if (ctx.actor.id !== cmd.expectedActorID) return fail(403);
    return ctx;
  };
  const receipt = async (ctx: ResourceContext) => {
    const row = (
      await ctx.query(
        sql`SELECT * FROM delivery_decision_grants WHERE staff_id=${cmd.expectedActorID} AND operation_key=${cmd.operationKey}`,
      )
    ).rows[0];
    if (!row) return null;
    if (JSON.stringify(verifyGrant(p, row).cmd) !== JSON.stringify(cmd)) return fail();
    return { revision: id(row.revision), action: cmd.action };
  };
  return decisionWrite(p, authorize, receipt, async (ctx) => {
    const { revision, view, active } = await state(ctx, cmd);
    if (revision !== cmd.expectedRevision || !view) return fail();
    const at = await dbTime(ctx);
    if (cmd.action === "grant") {
      if (active || cmd.expectedViewRevision !== view.revision || cmd.validUntil <= at)
        return fail();
      const account = await p.findByID({
        collection: "customer-accounts",
        id: cmd.customerID,
        req: ctx.req,
        depth: 0,
        disableErrors: true,
      });
      if (!account?.active || !account.verifiedAt) return fail(404);
    } else if (!active) return fail();
    const key = id(
      (await ctx.query(sql`SELECT nextval('delivery_decision_grants_id_seq')::int AS id`)).rows[0]
        .id,
    );
    const record = JSON.stringify({ cmd, at });
    const mac = signature(p, {
      id: key,
      staff_id: cmd.expectedActorID,
      customer_id: cmd.customerID,
      service_case_id: cmd.caseID,
      view_id: view.id,
      revision: revision + 1,
      operation_key: cmd.operationKey,
      action: cmd.action,
      record,
    });
    await ctx.query(sql`INSERT INTO delivery_decision_grants(id,staff_id,customer_id,service_case_id,view_id,revision,operation_key,action,record,signature)
 VALUES(${key},${cmd.expectedActorID},${cmd.customerID},${cmd.caseID},${view.id},${revision + 1},${cmd.operationKey},${cmd.action},${record},${mac})`);
  });
}
