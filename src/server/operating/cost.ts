import { createHash } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import { CrmError } from "../../lib/crm";
import { parseAnchor, parseSource } from "../../lib/operating/basis";
import { coverage, parseFact, summarizeCosts, type Fact } from "../../lib/operating/cost-coverage";
import { catalogInstant } from "../../lib/quote-time";
import { choice, integer, invalid, shape, uuid } from "../../lib/quote-v3-fields";
import { costAccess, unavailable, withCostScope, type CostScope } from "./cost-access";
import type { Context, Receipt, Tx } from "./store";
export type { CostScope };

const read = shape({
  operationKey: uuid,
  access: costAccess,
  anchor: parseAnchor,
  source: parseSource,
  expectedVersion: integer(2147483646, 0),
  reason: choice(["record", "reverse"] as const),
  evidenceRef: uuid,
  fact: parseFact,
});
export type CostEntry = ReturnType<typeof read>;
const conflict = () => new CrmError("票项来源、覆盖金额或版本冲突", 409);

function parse(raw: unknown) {
  try {
    const v = read(raw);
    const { access, anchor, source, fact } = v;
    if (
      source.sourceType !== "expense-line" ||
      source.purpose !== "cost" ||
      source.version !== 1 ||
      source.event > 2147483647
    )
      return invalid();
    if ("caseID" in access) {
      if (
        anchor.kind !== "case" ||
        anchor.caseID !== access.caseID ||
        ["channel", "fixed"].includes(fact.category)
      )
        return invalid();
    } else {
      if (
        anchor.kind !== "channel-period" ||
        anchor.channel !== access.channel ||
        anchor.month !== access.month ||
        !["channel", "fixed", "commission"].includes(fact.category)
      )
        return invalid();
    }
    return v;
  } catch {
    throw new CrmError("费用输入无效", 400);
  }
}

async function active(tx: Tx, scope: string, through: number) {
  const result = await tx.query(sql`SELECT l.fact FROM operating_cost.events e
 JOIN operating_cost.lines l ON l.team_id=e.team_id AND l.source_event=e.source_event
 WHERE e.team_id=${tx.teamID} AND l.scope=${scope}::jsonb AND e.id<=${through} AND e.reason='record'
 AND NOT EXISTS(SELECT FROM operating_cost.events n WHERE n.prior_id=e.id AND n.id<=${through})`);
  return result.rows.map((r) => parseFact(r.fact));
}

async function validateCoverage(tx: Tx, scope: string, fact: Fact) {
  if (!fact.includes.length) return;
  const used = coverage(await active(tx, scope, 2147483647));
  const { rows } = await tx.query(sql`SELECT fact FROM operating_cost.lines
 WHERE team_id=${tx.teamID} AND scope=${scope}::jsonb
 AND line_ref=ANY(${"{" + fact.includes.map((i) => i.lineRef).join(",") + "}"}::uuid[])`);
  const children = rows.map((r) => parseFact(r.fact));
  for (const item of fact.includes) {
    const child = children.find((f) => f.lineRef === item.lineRef);
    if (
      !child ||
      child.currency !== fact.currency ||
      child.bearer !== fact.bearer ||
      !(fact.category === "supplier"
        ? ["transport", "third-party"].includes(child.category)
        : child.category === "commission")
    )
      throw unavailable();
    if (
      (used.get(item.lineRef) ?? 0n) + BigInt(item.amountMinor) >
      BigInt(child.amountMinor ?? "0")
    )
      throw conflict();
  }
}

async function requireHandoff(tx: Tx, v: CostEntry) {
  const { access, fact } = v;
  if (!fact.timeID) return;
  if (!("caseID" in access)) throw unavailable();
  const linked = await tx.query(sql`SELECT FROM operating_time.entries e
 LEFT JOIN operating_time.conversions l ON l.inquiry_id=e.inquiry_id AND l.team_id=e.team_id
 LEFT JOIN operating_time.segments b ON b.segment_key=e.segment_key AND b.team_id=e.team_id
 JOIN public.service_cases c ON c.id=${access.caseID}
 WHERE e.id=${fact.timeID} AND e.team_id=${tx.teamID} AND e.minutes>0 AND e.revision=1
 AND (e.segment_key IS NOT NULL OR l.inquiry_id=c.inquiry_id)
 AND coalesce(b.case_id,l.case_id)=c.id AND coalesce(b.client_id,l.client_id)=${access.clientID}
 AND coalesce(b.payer_ref,l.payer_ref)=${access.payerRef}
 AND NOT EXISTS(SELECT FROM operating_time.entries n WHERE n.source_event=e.source_event AND n.team_id=e.team_id AND n.minutes=0)`);
  if (!linked.rows.length) throw unavailable();
}

export async function recordCost(ctx: Context, input: CostEntry): Promise<Receipt> {
  const v = parse(input);
  return withCostScope(ctx, v.access, "record-expense", async (tx, scope) => {
    const { teamID, actorID, query } = tx;
    const { operationKey, fact, expectedVersion, source, reason } = v;
    const inputDigest = createHash("sha256").update(JSON.stringify(v)).digest("hex");
    // Serialize source and child claims across all scopes of the same entity.
    await query(sql`SELECT pg_advisory_xact_lock(726293,${teamID})`);
    const proof = await query(sql`SELECT FROM operating_cost.lines l
 JOIN public.finance_staff_bindings a ON a.staff_id=l.approved_by
 JOIN public.finance_staff_bindings b ON b.staff_id=${actorID} AND b.person_id<>a.person_id
 JOIN public.staff s ON s.id=a.staff_id AND s.team_id=l.team_id AND s.active AND s.role::text IN ('manager','admin')
 WHERE l.team_id=${teamID} AND l.source_event=${source.event} AND l.scope=${scope}::jsonb
 AND l.fact=${JSON.stringify(fact)}::jsonb AND clock_timestamp()>=${catalogInstant(fact.occurredAt)}::timestamptz FOR SHARE OF s`);
    if (!proof.rows.length) throw unavailable();
    const prior = await query(sql`SELECT id,input_digest,revision FROM operating_cost.events
 WHERE team_id=${teamID} AND actor_id=${actorID} AND operation_key=${operationKey}`);
    if (prior.rows.length) {
      const row = prior.rows[0];
      if (row.input_digest !== inputDigest) throw conflict();
      return {
        operationKey,
        inputDigest,
        eventID: Number(row.id),
        resultVersion: Number(row.revision),
      };
    }
    const latest = (
      await query(sql`SELECT id,revision FROM operating_cost.events
 WHERE team_id=${teamID} AND source_event=${source.event} ORDER BY revision DESC LIMIT 1 FOR UPDATE`)
    ).rows[0];
    if (
      (latest?.revision ?? 0) !== expectedVersion ||
      (reason === "record") !== (expectedVersion % 2 === 0)
    )
      throw conflict();
    if (reason === "record") {
      await requireHandoff(tx, v);
      await validateCoverage(tx, scope, fact);
    }
    const resultVersion = expectedVersion + 1;
    const result = await query(sql`INSERT INTO operating_cost.events
 (team_id,actor_id,grant_version,operation_key,input_digest,source_event,revision,prior_id,reason,evidence_ref,occurred_at)
 VALUES(${teamID},${actorID},${v.access.version},${operationKey},${inputDigest},${source.event},${resultVersion},
 ${latest?.id ?? null},${reason},${v.evidenceRef},${catalogInstant(fact.occurredAt)}) RETURNING id`);
    return { operationKey, inputDigest, resultVersion, eventID: Number(result.rows[0].id) };
  });
}

export async function readCosts(ctx: Context, access: CostScope, through = 2147483647) {
  if (!Number.isSafeInteger(through) || through < 0 || through > 2147483647)
    throw new CrmError("费用截止点无效", 400);
  return withCostScope(ctx, access, "detail", async (tx, scope) =>
    summarizeCosts(await active(tx, scope, through)),
  );
}
