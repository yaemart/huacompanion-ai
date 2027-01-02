import { createHash } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import { isOperator, relationID } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { parseAnchor, parseSource } from "../../lib/operating/basis";
import { catalogInstant } from "../../lib/quote-time";
import { choice, integer, record, shape, uuid, invalid } from "../../lib/quote-v3-fields";
import { recheckNativeStaff } from "../crm/access";
import { financeStorage } from "../finance/storage";
import { withOperatingScope, type Action } from "./access";
import { checkAccessSchema } from "./access-schema";
import { checkOperatingVersion } from "./schema";
import type { Context, Tx, Receipt } from "./store";
import { checkTime } from "./time-schema";
import { freezeMinutes } from "./rates";
export { readLabor } from "./rates";

const id = integer(2147483647);
const flag = (v: unknown) => (typeof v === "boolean" ? v : invalid());
const lead = shape({ inquiryID: id, version: id });
const target = shape({
  kind: choice(["record-time"] as const),
  version: id,
  caseID: id,
  clientID: id,
  payerRef: uuid,
});
const read = shape({
  operationKey: uuid,
  access: (v: unknown): Action | ReturnType<typeof lead> =>
    "inquiryID" in record(v) ? lead(v) : target(v),
  source: parseSource,
  anchor: parseAnchor,
  expectedVersion: integer(2147483646, 0),
  occurredAt: (v: unknown) => {
    if (typeof v !== "string" || v.trim() !== v || Date.parse(catalogInstant(v)) % 60000 !== 0)
      return invalid();
    return v;
  },
  minutes: integer(1440, 0),
  role: choice(["operations", "manager", "admin"] as const),
  stage: choice(["presales", "preparation", "travel-wait", "onsite", "aftercare"] as const),
  coordination: flag,
  founder: flag,
  rework: flag,
  reason: choice(["record", "correct", "reverse"] as const),
  evidenceRef: uuid,
});
export type TimeEntry = ReturnType<typeof read>;
const deny = () => new CrmError("经营工时范围不可用", 404);
const conflict = () => new CrmError("工时来源、时段或版本冲突", 409);

function parse(raw: unknown) {
  try {
    const row = record(raw);
    const access = record(row.access);
    if ("kind" in access && access.kind !== "record-time")
      throw new CrmError("需要本人录时权限", 403);
    const v = read(row);
    const { source, anchor, reason, expectedVersion, minutes } = v;
    if (
      source.sourceType !== "internal-time" ||
      source.purpose !== "labor" ||
      source.version !== 1 ||
      source.event > 2147483647 ||
      (reason === "record") !== (expectedVersion === 0) ||
      (reason === "reverse") !== (minutes === 0)
    )
      return invalid();
    if ("inquiryID" in v.access) {
      if (
        anchor.kind !== "inquiry" ||
        anchor.inquiryID !== v.access.inquiryID ||
        v.stage !== "presales"
      )
        return invalid();
    } else if (anchor.kind === "inquiry") {
      if (v.stage !== "presales") return invalid();
    } else if (
      anchor.kind !== "segment" ||
      anchor.caseID !== v.access.caseID ||
      v.stage === "presales"
    )
      return invalid();
    return v;
  } catch (e) {
    if (e instanceof CrmError) throw e;
    throw new CrmError("工时输入无效", 400);
  }
}

// Pre-sale inquiries may have neither a service case nor a paying customer.
// Require an explicit inquiry grant and an active owner, never a dummy case.
async function presales(tx: Tx, ctx: Context, access: ReturnType<typeof lead>) {
  await checkOperatingVersion(tx, true);
  await checkAccessSchema(tx);
  await checkTime(tx);
  const actor = await recheckNativeStaff(ctx.p, ctx.user, tx.req);
  if (!isOperator(actor) || actor.id !== tx.actorID || relationID(actor.team) !== tx.teamID)
    throw deny();
  const locked = await tx.query(sql`SELECT g.id FROM operating_time.presales_grants g
   JOIN public.inquiries i ON i.id=g.inquiry_id AND i.team_id=g.team_id AND i.owner_id=g.staff_id
   JOIN public.finance_roster r ON r.staff_id=g.staff_id AND r.team_id=g.team_id AND r.provider_id IS NULL
   JOIN public.finance_staff_bindings b ON b.staff_id=r.staff_id AND b.person_id=r.person_id AND b.roster_ref=r.roster_ref
   WHERE g.id=${access.version} AND g.inquiry_id=${access.inquiryID}
    AND g.staff_id=${tx.actorID} AND g.team_id=${tx.teamID} FOR UPDATE OF g FOR SHARE OF i`);
  if (!locked.rows.length) throw deny();
  // Serialize the handover with linkInquiryTime, then read the committed link.
  await tx.query(sql`SELECT pg_advisory_xact_lock(726292,${access.inquiryID})`);
  const revoked = await tx.query(
    sql`SELECT FROM operating_time.withdrawals WHERE grant_id=${access.version}
        UNION ALL SELECT FROM operating_time.conversions WHERE inquiry_id=${access.inquiryID}`,
  );
  if (revoked.rows.length) throw deny();
}

function receipt(
  input: TimeEntry,
  inputDigest: string,
  eventID: number,
  resultVersion: number,
): Receipt {
  return { operationKey: input.operationKey, inputDigest, eventID, resultVersion };
}

async function append(tx: Tx, v: TimeEntry): Promise<Receipt> {
  const { query, teamID, actorID } = tx;
  await checkTime(tx);
  const { source, anchor, access, minutes, role, occurredAt, operationKey, expectedVersion } = v;
  const start = Date.parse(catalogInstant(occurredAt));
  const end = new Date(start + minutes * 60000).toISOString();
  const staff = await query(sql`SELECT b.person_id,clock_timestamp()>=${end}::timestamptz AS elapsed
   FROM public.finance_staff_bindings b JOIN public.staff s ON s.id=b.staff_id
   WHERE s.id=${actorID} AND s.active AND s.team_id=${teamID} AND s.role::text=${role} FOR SHARE OF s`);
  if (!staff.rows.length) throw deny();
  const person = String(staff.rows[0].person_id);
  if (!staff.rows[0].elapsed) throw new CrmError("不能预记工时", 400);
  const inquiry = anchor.kind === "inquiry" ? anchor.inquiryID : null;
  const segment = anchor.kind === "segment" ? anchor.segmentKey : null;
  if (anchor.kind === "inquiry" && "caseID" in access) {
    const valid = await query(sql`SELECT FROM operating_time.conversions l
      JOIN public.service_cases c ON c.id=l.case_id AND c.inquiry_id=l.inquiry_id
      WHERE l.inquiry_id=${inquiry} AND l.case_id=${access.caseID} AND l.team_id=${teamID}
        AND l.client_id=${access.clientID} AND l.payer_ref=${access.payerRef}`);
    if (!valid.rows.length) throw deny();
  }
  if (anchor.kind === "segment" && "caseID" in access) {
    const valid =
      await query(sql`SELECT FROM operating_time.segments s JOIN public.delivery_bindings b
    ON b.item_id=s.item_id AND b.service_case_id=s.case_id
    WHERE s.case_id=${access.caseID} AND s.team_id=${teamID} AND s.client_id=${access.clientID}
    AND s.payer_ref=${access.payerRef} AND s.segment_key=${segment} AND b.line_id=${anchor.itemKey}`);
    if (!valid.rows.length) throw deny();
  }
  // Serialize one person's schedule across aliases, then the stable source.
  await query(sql`SELECT pg_advisory_xact_lock(726289,hashtext(${person}))`);
  await query(sql`SELECT pg_advisory_xact_lock(726290,${source.event})`);
  const digest = createHash("sha256").update(JSON.stringify(v)).digest("hex");
  const prior = await query(sql`SELECT id,input_digest,revision FROM operating_time.entries
    WHERE team_id=${teamID} AND staff_id=${actorID} AND operation_key=${operationKey}`);
  if (prior.rows.length) {
    const row = prior.rows[0];
    if (row.input_digest !== digest) throw conflict();
    return receipt(v, digest, Number(row.id), Number(row.revision));
  }
  const latest = (
    await query(sql`SELECT id,staff_id,inquiry_id,segment_key,revision,minutes,role
   FROM operating_time.entries WHERE team_id=${teamID} AND source_event=${source.event}
   ORDER BY revision DESC LIMIT 1 FOR UPDATE`)
  ).rows[0];
  if (
    (latest?.revision ?? 0) !== expectedVersion ||
    (latest &&
      (latest.staff_id !== actorID ||
        latest.inquiry_id !== inquiry ||
        latest.segment_key !== segment ||
        latest.role !== role ||
        latest.minutes === 0))
  )
    throw conflict();
  if (minutes) {
    const overlap =
      await query(sql`SELECT FROM operating_time.entries e JOIN public.finance_staff_bindings b ON b.staff_id=e.staff_id
   WHERE b.person_id=${person} AND e.minutes>0 AND e.id<>${latest?.id ?? 0}
    AND NOT EXISTS(SELECT FROM operating_time.entries n WHERE n.prior_id=e.id)
    AND e.occurred_at<${end} AND e.occurred_at+e.minutes*interval '1 minute'>${new Date(start).toISOString()} LIMIT 1`);
    if (overlap.rows.length) throw conflict();
  }
  const breakdown = await freezeMinutes(tx, role, start, minutes, {
    inquiry,
    segment,
    previousID: Number(latest?.id ?? 0),
  });
  const grantKind = "caseID" in access ? "case" : "inquiry";
  const revision = expectedVersion + 1;
  const result = await query(sql`INSERT INTO operating_time.entries
 (team_id,staff_id,role,grant_kind,grant_version,operation_key,input_digest,source_event,revision,prior_id,
 inquiry_id,segment_key,occurred_at,original_time,minutes,delta_minutes,stage,coordination,founder,rework,reason,evidence_ref,breakdown)
 VALUES(${teamID},${actorID},${role},${grantKind},${access.version},${operationKey},${digest},${source.event},${revision},${latest?.id ?? null},
 ${inquiry},${segment},${new Date(start).toISOString()},${occurredAt},${minutes},${minutes - Number(latest?.minutes ?? 0)},${v.stage},
 ${v.coordination},${v.founder},${v.rework},${v.reason},${v.evidenceRef},${JSON.stringify(breakdown)}::jsonb) RETURNING id`);
  return receipt(v, digest, Number(result.rows[0].id), revision);
}

export async function recordTime(ctx: Context, input: TimeEntry): Promise<Receipt> {
  const v = parse(input);
  const { access } = v;
  if (ctx.readOnly) throw new CrmError("经营盘点只读", 403);
  if ("caseID" in access) return withOperatingScope(ctx, access, (tx) => append(tx, v));
  const bound = Object.freeze({ ...ctx });
  return financeStorage(bound.p, false, async (db) => {
    const actor = await recheckNativeStaff(bound.p, bound.user, db.req);
    const tx = { ...db, actorID: Number(actor.id), teamID: Number(relationID(actor.team)) };
    await presales(tx, bound, access);
    const saved = await append(tx, v);
    await presales(tx, bound, access);
    return saved;
  });
}

const conversion = shape({
  operationKey: uuid,
  inquiryID: id,
  evidenceRef: uuid,
  occurredAt: (v: unknown) => {
    if (typeof v !== "string" || v.trim() !== v) return invalid();
    catalogInstant(v);
    return v;
  },
});

// The order's own inquiry is the only admissible origin. A conversion adds
// one attribution link; it never copies or updates a minute of work.
export async function linkInquiryTime(
  ctx: Context,
  action: Action,
  raw: ReturnType<typeof conversion>,
): Promise<Receipt> {
  if (action.kind !== "correct-attribution") throw new CrmError("需要归因更正权限", 403);
  let input;
  try {
    input = conversion(raw);
  } catch {
    throw new CrmError("转单输入无效", 400);
  }
  return withOperatingScope(ctx, action, async (tx, s) => {
    await checkTime(tx);
    if (s.kind !== "correct-attribution") throw new CrmError("需要归因更正权限", 403);
    const { operationKey, inquiryID, evidenceRef } = input;
    const { teamID, actorID, caseID, clientID, payerRef, version } = s;
    await tx.query(sql`SELECT pg_advisory_xact_lock(726292,${inquiryID})`);
    const origin = await tx.query(
      sql`SELECT FROM public.service_cases c JOIN public.inquiries i ON i.id=c.inquiry_id
      WHERE c.id=${caseID} AND c.inquiry_id=${inquiryID}
      AND clock_timestamp()>=${catalogInstant(input.occurredAt)}::timestamptz`,
    );
    if (!origin.rows.length) throw deny();
    const inputDigest = createHash("sha256")
      .update(JSON.stringify([s, input]))
      .digest("hex");
    const inserted = await tx.query(sql`INSERT INTO operating_time.conversions
    (inquiry_id,case_id,team_id,client_id,payer_ref,actor_id,grant_version,operation_key,input_digest,evidence_ref,occurred_at,original_time)
    VALUES(${inquiryID},${caseID},${teamID},${clientID},${payerRef},${actorID},${version},
      ${operationKey},${inputDigest},${evidenceRef},${catalogInstant(input.occurredAt)},${input.occurredAt}) ON CONFLICT DO NOTHING RETURNING id`);
    if (inserted.rows.length)
      return { operationKey, inputDigest, eventID: Number(inserted.rows[0].id), resultVersion: 1 };
    const prior = await tx.query(sql`SELECT id FROM operating_time.conversions
    WHERE team_id=${teamID} AND actor_id=${actorID} AND operation_key=${operationKey} AND input_digest=${inputDigest}`);
    if (prior.rows.length !== 1) throw conflict();
    return { operationKey, inputDigest, eventID: Number(prior.rows[0].id), resultVersion: 1 };
  });
}
