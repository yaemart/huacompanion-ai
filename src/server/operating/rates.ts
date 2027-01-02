import { sql } from "@payloadcms/db-postgres";
import { rateAt, groupCost, minuteVariance } from "../../lib/operating/basis";
import type { Rate } from "../../lib/operating/types";
import { CrmError } from "../../lib/crm";
import type { Tx } from "./store";
import { withOperatingScope, type Action } from "./access";
import type { Context } from "./store";
import { checkTime } from "./time-schema";

type StoredRate = Rate & { id: number };
type Slice = { day: string; minutes: number; rate_version: number | null; rate_id: number | null };
type Row = Record<string, unknown>;
function rate(row: Row): StoredRate {
  return {
    id: Number(row.rate_id),
    version: Number(row.version),
    currency: row.currency as Rate["currency"],
    rounding: row.rounding as Rate["rounding"],
    numerator: BigInt(String(row.numerator)),
    denominator: BigInt(String(row.denominator)),
    validFrom: new Date(String(row.valid_from)).toISOString(),
    validUntil: row.valid_until === null ? null : new Date(String(row.valid_until)).toISOString(),
  };
}

const shanghai = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Asia/Shanghai",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

// Whole-minute intervals, split at Shanghai midnight and each price boundary.
// Missing and ambiguous prices stay visible as unpriced minutes.
export async function freezeMinutes(
  tx: Tx,
  role: string,
  start: number,
  minutes: number,
  scope: { inquiry: number | null; segment: string | null; previousID: number },
) {
  if (!minutes) return [];
  const { rows } = await tx.query(sql`SELECT r.*,r.id AS rate_id FROM operating_time.rates r
    JOIN public.finance_staff_bindings a ON a.staff_id=r.approved_by
    JOIN public.finance_staff_bindings b ON b.staff_id=r.staff_id AND b.person_id<>a.person_id
    WHERE r.team_id=${tx.teamID} AND r.staff_id=${tx.actorID} AND r.role=${role}
    AND r.valid_from<${new Date(start + minutes * 60000).toISOString()}
    AND (r.valid_until IS NULL OR r.valid_until>${new Date(start).toISOString()})`);
  const rates = rows.map(rate);
  const result: Slice[] = [];
  for (let i = 0; i < minutes; i++) {
    const t = new Date(start + i * 60000);
    const day = shanghai.format(t);
    const chosen = rateAt(rates, t.toISOString()) as StoredRate | null;
    const previous = result.at(-1);
    const selected = chosen?.id ?? null;
    if (previous && previous.day === day && previous.rate_id === selected) previous.minutes++;
    else result.push({ day, minutes: 1, rate_version: chosen?.version ?? null, rate_id: selected });
  }
  // Validate the same groups used by the report while the person lock is held.
  // A replacement supersedes the previous revision in full.
  if (result.some((part) => part.rate_id !== null)) {
    const { inquiry, segment, previousID } = scope;
    const used = await tx.query(sql`SELECT d.day::text AS day,d.rate_id,sum(d.minutes)::text AS used
      FROM operating_time.entries e JOIN operating_time.slices d ON d.event_id=e.id
      WHERE e.staff_id=${tx.actorID} AND e.team_id=${tx.teamID}
        AND e.inquiry_id IS NOT DISTINCT FROM ${inquiry}::integer
        AND e.segment_key IS NOT DISTINCT FROM ${segment}::uuid
        AND e.id<>${previousID} AND d.rate_id IS NOT NULL
        AND NOT EXISTS(SELECT FROM operating_time.entries n WHERE n.prior_id=e.id)
      GROUP BY d.day,d.rate_id`);
    const totals = new Map<string, bigint>();
    for (const row of used.rows) totals.set(`${row.day}:${row.rate_id}`, BigInt(String(row.used)));
    for (const part of result) {
      if (part.rate_id === null) continue;
      const key = `${part.day}:${part.rate_id}`;
      const total = (totals.get(key) ?? 0n) + BigInt(part.minutes);
      totals.set(key, total);
      const price = rates.find((r) => r.id === part.rate_id);
      if (!price) throw new CrmError("工时单价无法核实", 503);
      try {
        groupCost([total], price);
      } catch {
        throw new CrmError("工时成本超出单项限额", 400);
      }
    }
  }
  return result;
}

function summarize(rows: Row[]) {
  const groups = new Map<string, { rate: Rate; parts: bigint[] }>();
  const bySegment = new Map<string, { minutes: number | null; budget: number | null }>();
  let minutes = 0,
    coordination = 0,
    founder = 0,
    rework = 0,
    gaps = 0;
  for (const row of rows) {
    const key = String(row.scoped_segment ?? "presales");
    const budget = row.budget_minutes === null ? null : Number(row.budget_minutes);
    if (row.minutes === null) {
      bySegment.set(key, { minutes: null, budget });
      continue;
    }
    const part = Number(row.minutes);
    minutes += part;
    if (row.coordination) coordination += part;
    if (row.founder) founder += part;
    if (row.rework) rework += part;
    if (row.scoped_segment) {
      bySegment.set(key, { minutes: (bySegment.get(key)?.minutes ?? 0) + part, budget });
    }
    if (!row.rate_id || row.version !== row.rate_version) {
      gaps += part;
      continue;
    }
    const k = JSON.stringify([row.day, key, row.rate_id]);
    const group = groups.get(k) ?? { rate: rate(row), parts: [] as bigint[] };
    group.parts.push(BigInt(part));
    groups.set(k, group);
  }
  const costs: Record<string, string> = {};
  for (const group of groups.values()) {
    const money = groupCost(group.parts, group.rate).value;
    if (!money) throw new CrmError("历史工时单价无法核实", 503);
    costs[money.currency] = (BigInt(costs[money.currency] ?? "0") + money.amountMinor).toString();
  }
  const segments = Array.from(bySegment, ([segmentKey, { minutes, budget }]) => ({
    segmentKey,
    minutes,
    budget,
    variance:
      budget === null || minutes === null
        ? null
        : Number(minuteVariance(BigInt(minutes), BigInt(budget)).minutes),
  }));
  return { minutes, coordination, founder, rework, costs, gaps, segments };
}

// This is an authorized case projection, not a list of employee rates.
// Select the latest revision at the cutoff before summing. Never join delivery
// reports into internal time, or infer a payer from the contact.
export async function readLabor(ctx: Context, action: Action, through = 2147483647) {
  if (action.kind !== "detail") throw new CrmError("需要经营明细权限", 403);
  if (!Number.isSafeInteger(through) || through < 0 || through > 2147483647)
    throw new CrmError("截止点无效", 400);
  return withOperatingScope(ctx, action, async (tx, s) => {
    if (s.kind !== "detail") throw new CrmError("需要经营明细权限", 403);
    await checkTime(tx);
    const { rows } = await tx.query(sql`WITH budgets AS (
    SELECT segment_key,budget_minutes FROM operating_time.segments
    WHERE team_id=${s.teamID} AND case_id=${s.caseID} AND client_id=${s.clientID}
     AND payer_ref=${s.payerRef} AND id<=${through}
   ), scoped AS (
    SELECT e.* FROM operating_time.entries e
    LEFT JOIN budgets b ON b.segment_key=e.segment_key
    LEFT JOIN operating_time.conversions l ON l.inquiry_id=e.inquiry_id AND l.team_id=e.team_id
     AND l.case_id=${s.caseID} AND l.client_id=${s.clientID} AND l.payer_ref=${s.payerRef} AND l.id<=${through}
    JOIN public.service_cases c ON c.id=${s.caseID}
    WHERE e.team_id=${s.teamID} AND e.id<=${through}
      AND (b.segment_key IS NOT NULL OR l.inquiry_id=c.inquiry_id)
      AND NOT EXISTS(SELECT FROM operating_time.entries next WHERE next.prior_id=e.id AND next.id<=${through})
   ), priced AS (
   SELECT e.segment_key,e.id AS event_id,e.coordination,e.founder,e.rework,
    d.day::text,d.minutes,d.rate_version,r.*,r.id AS rate_id
   FROM scoped e JOIN operating_time.slices d ON d.event_id=e.id
   LEFT JOIN operating_time.rates r ON r.id=d.rate_id AND r.team_id=e.team_id
    AND r.staff_id=e.staff_id AND r.role=e.role
   )
   SELECT p.*,coalesce(p.segment_key,b.segment_key) AS scoped_segment,b.budget_minutes
   FROM priced p FULL JOIN budgets b ON b.segment_key=p.segment_key
   ORDER BY scoped_segment,p.event_id,p.day`);
    return summarize(rows);
  });
}
