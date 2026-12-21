import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import {
  quoteV3Choice as choice,
  quoteV3Literal as literal,
  quoteV3Shape as shape,
  quoteV3Text as text,
  quoteV3Integer,
} from "../../lib/quote-v3-contract";
import { catalogInstant } from "../../lib/quote-time";
import type { CrmActor } from "../crm/access";
import { item, id, parse, resourceFail as fail } from "./resource-contract";
import { resourceWrite, verifyResourceRecord, type DeliveryContext } from "./resource-transaction";
import { currentOrigin, append, lockAllocated, checkActive } from "./resources";
import { dbTime, lockPools, checkCapacity } from "./capacity";
import { qualify } from "./resource-qualification";
import { paymentGate } from "./payment-gate";

const target = { ...item, protocol: literal("delivery-execution-v1") };
const reportFields = {
  unit: choice(["minute", "action"] as const),
  amount: quoteV3Integer(600000),
  performedAt: catalogInstant,
  goal: choice(["achieved", "not-achieved", "unknown"] as const),
  summary: text(500),
  complete: (value: unknown) => (typeof value === "boolean" ? value : fail(400)),
};
const report = shape(reportFields);
const workInput = shape({
  ...target,
  ...reportFields,
  actionTaken: text(1000),
  evidence: text(2000),
});
const pauseInput = shape({ ...target, reason: text(1000) });
const resumeInput = shape(target);

export function measure(line: { unit: string; quantity: number }) {
  const hourly = line.unit === "per-hour";
  return { unit: hourly ? "minute" : "action", total: line.quantity * (hourly ? 60 : 1) };
}

// Public reports live in signed receipts. The action description and restricted evidence stay
// on the associated private arrangement. Verify the entire sequence, including prior bookings.
export async function workHistory(
  ctx: DeliveryContext,
  itemID: number,
  line: { unit: string; quantity: number },
) {
  const { rows } = await ctx.query(sql`SELECT a.id,a.revision,a.recorded_at,e.action,e.result
 FROM delivery_arrangements a LEFT JOIN delivery_resource_events e ON e.arrangement_id=a.id
 WHERE a.item_id=${itemID} ORDER BY a.revision`);
  const reports: ReturnType<typeof report>[] = [];
  const { unit, total } = measure(line);
  let done = 0;
  let startedAt: string | null = null;
  for (const [index, row] of rows.entries()) {
    if (row.revision !== index + 2 || !row.action) return fail(503);
    await verifyResourceRecord(ctx, { arrangement: id(row.id) });
    if (row.action === "start") startedAt = new Date(row.recorded_at as string).toISOString();
    if (row.action !== "work") continue;
    try {
      const value = report(JSON.parse(String(row.result)).report);
      done += value.amount;
      if (value.unit !== unit || done > total || value.complete !== (done === total))
        return fail(503);
      reports.push(value);
    } catch {
      return fail(503);
    }
  }
  return { reports, startedAt, unit, total, done, remaining: total - done };
}

export async function recordWork(p: Payload, user: CrmActor, raw: unknown) {
  const cmd = parse(workInput, raw);
  return resourceWrite(p, user, "work", cmd, async (ctx) => {
    const { history: h, subject, line } = await currentOrigin(ctx, user, cmd, "start");
    if (h?.phase !== "in-progress") return fail();
    const previous = await workHistory(ctx, cmd.itemID, line);
    const { now, payment } = await checkActive(ctx, cmd, h, subject, line, cmd.performedAt);
    if (
      !previous.startedAt ||
      cmd.performedAt < previous.startedAt ||
      cmd.performedAt < (previous.reports.at(-1)?.performedAt ?? "") ||
      cmd.unit !== previous.unit ||
      cmd.amount > previous.remaining ||
      cmd.complete !== (cmd.amount === previous.remaining)
    )
      return fail();
    const phase = cmd.complete ? "delivered" : "in-progress";
    const details = { ...h.details, payment, actionTaken: cmd.actionTaken, evidence: cmd.evidence };
    const event = await append(
      ctx,
      cmd,
      subject.capabilityID,
      { ...h, details },
      now,
      phase,
      h.reservationID,
      phase,
    );
    const summary = shape(reportFields, true)(cmd);
    return { ...event, result: { ...event.result, report: summary } };
  });
}

export async function pauseItem(p: Payload, user: CrmActor, raw: unknown) {
  const cmd = parse(pauseInput, raw);
  return resourceWrite(p, user, "pause", cmd, async (ctx) => {
    const { history: h, subject } = await currentOrigin(ctx, user, cmd, "start");
    if (!h || !["confirmed", "in-progress"].includes(h.phase)) return fail();
    await lockAllocated(ctx, h.reservationID);
    const details = { previous: h.phase, reason: cmd.reason };
    return append(
      ctx,
      cmd,
      subject.capabilityID,
      { ...h, details },
      await dbTime(ctx),
      "paused",
      h.reservationID,
      "paused",
    );
  });
}

export async function resumeItem(p: Payload, user: CrmActor, raw: unknown) {
  const cmd = parse(resumeInput, raw);
  return resourceWrite(p, user, "resume", cmd, async (ctx) => {
    const { history: h, subject, line } = await currentOrigin(ctx, user, cmd, "start");
    if (h?.phase !== "paused") return fail();
    const windows = await lockPools(ctx, subject, h.startsAt, h.endsAt);
    const now = await dbTime(ctx);
    await qualify(ctx, subject, line, now);
    if (h.endsAt > now)
      await checkCapacity(ctx, windows, h.startsAt > now ? h.startsAt : now, h.endsAt, now, null);
    const history = await workHistory(ctx, cmd.itemID, line);
    const payment = await paymentGate(ctx, cmd, now, history.startedAt ? "work" : "schedule");
    if (payment.payment === "pending") return fail();
    return append(
      ctx,
      cmd,
      subject.capabilityID,
      { ...h, details: { previous: h.phase, payment } },
      now,
      "pending",
      h.reservationID,
      "pending",
    );
  });
}
