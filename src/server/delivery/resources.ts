import { sql } from "@payloadcms/db-postgres";
import { isDeepStrictEqual } from "node:util";
import { CrmError } from "../../lib/crm";
import type { Payload } from "payload";
import { isManager } from "../../cms/access";
import { validateQuoteV3Stored } from "../../lib/quote-v3-contract";
import { validateQuoteV3Reference } from "../../lib/quote-v3-protocol";
import { quoteCatalogContext } from "../business/quote-v3-catalog";
import { verifyQuoteV3ReviewProof } from "../business/quote-v3-revalidate";
import type { CrmActor } from "../crm/access";
import { requireAccessTarget } from "../customer/access-auth";
import { effectiveContract } from "./effective-contract";
import { deliveryEvidence } from "./pending-evidence";
import { readDeliveryTransaction } from "./transaction";
import {
  reserveInput,
  confirmInput,
  releaseInput,
  startInput,
  parse,
  id,
  resourceFail as fail,
  type ItemInput,
} from "./resource-contract";
import {
  resourceWrite,
  resourceContext,
  verifyResourceRecord,
  type ResourceContext,
  type DeliveryContext,
} from "./resource-transaction";
import { dbTime, lockPools, checkCapacity, type Subject } from "./capacity";
import { qualify } from "./resource-qualification";
import type { QuoteV3FrozenLine } from "../../lib/quote-v3-types";
import { decisionBlocksExecution } from "./decision-evidence";
import { paymentGate, type PaymentTarget } from "./payment-gate";
export { registerCapacity } from "./capacity";

export async function latest(ctx: DeliveryContext, itemID: number) {
  const { query } = ctx;
  const row = (
    await query(sql`SELECT id,revision,reservation_id,phase,starts_at,ends_at,expires_at,details
    FROM delivery_arrangements WHERE item_id=${itemID} ORDER BY revision DESC LIMIT 1`)
  ).rows[0];
  if (!row) return null;
  await verifyResourceRecord(ctx, { arrangement: id(row.id) });
  const instant = (v: unknown) =>
    v instanceof Date ? v.toISOString() : new Date(String(v)).toISOString();
  return {
    revision: id(row.revision),
    reservationID: id(row.reservation_id),
    phase: String(row.phase),
    startsAt: instant(row.starts_at),
    endsAt: instant(row.ends_at),
    expiresAt: instant(row.expires_at),
    details: row.details as Record<string, unknown>,
  };
}

export function activeDeliveryStage(stage: string) {
  return ["accepted", "scheduled", "in-service"].includes(stage);
}

export async function currentOrigin(
  ctx: ResourceContext,
  user: CrmActor,
  cmd: Omit<ItemInput, "protocol" | "operationKey">,
  action: "reserve" | "confirm" | "start" | "release" | "read",
) {
  const { p, req, query, actor } = ctx;
  const parent = (
    await query(sql`SELECT c.id,i.owner_id FROM service_cases c JOIN inquiries i ON c.inquiry_id=i.id
    WHERE c.id=${cmd.caseID} ${ctx.readOnly ? sql`` : sql`FOR UPDATE OF c,i`}`)
  ).rows[0];
  if (!parent) return fail(404);
  if (
    action !== "read" &&
    (await query(sql`SELECT 1 FROM delivery_closures WHERE service_case_id=${cmd.caseID}`)).rows
      .length
  )
    return fail();
  const scope = await quoteCatalogContext(p, user, cmd, req, !ctx.readOnly);
  if (action !== "read" && (action === "start" ? parent.owner_id !== actor.id : !isManager(actor)))
    return fail(403);
  const c = await p.findByID({ collection: "service-cases", id: cmd.caseID, depth: 0, req });
  if (action !== "release" && !activeDeliveryStage(c.stage)) return fail();
  const item = (
    await query(sql`SELECT id,line_id,quote_id FROM delivery_items
    WHERE id=${cmd.itemID} AND service_case_id=${c.id} ${ctx.readOnly ? sql`` : sql`FOR UPDATE`}`)
  ).rows[0];
  if (!item) return fail(404);
  if (
    item.line_id !== cmd.lineId ||
    item.quote_id !== cmd.quoteID ||
    c.acceptedQuote !== cmd.quoteID
  )
    return fail();
  if (action !== "read" && (await decisionBlocksExecution(ctx, cmd.itemID))) return fail();
  const history = await latest(ctx, cmd.itemID);
  if ((history?.revision ?? 1) !== cmd.expectedItemRevision) return fail();
  const evidence = await deliveryEvidence(p, req, [c]);
  const source = evidence.sources.get(c.id);
  if (!source?.existing || source.quote.reviewStatus !== "approved") return fail(503);
  const q = validateQuoteV3Stored(source.quote);
  const effective = await effectiveContract(ctx, q);
  if (action !== "read" && (effective.paused.has(cmd.itemID) || effective.archived.has(cmd.itemID)))
    return fail();
  const line = effective.lines.get(cmd.itemID);
  if (
    !line ||
    q.revision !== cmd.quoteRevision ||
    q.contractFingerprint !== cmd.contractFingerprint
  )
    return fail();
  await verifyQuoteV3ReviewProof(p, user, req, scope, q.id);
  return {
    history,
    line,
    subject: await resourceSubject(
      ctx,
      q.id,
      line.lineId,
      scope.teamID,
      effective.references.get(line.lineId),
    ),
  };
}

async function resourceSubject(
  { query }: DeliveryContext,
  quoteID: number,
  lineID: string,
  teamID: number,
  amended?: ReturnType<typeof validateQuoteV3Reference>,
) {
  if (amended)
    return {
      kind: amended.subjectType,
      id: amended.subjectID,
      team: teamID,
      capabilityID: amended.capabilityID,
    };
  const link = (
    await query(sql`SELECT definition,capability_id,team_id FROM service_quote_catalog_links
    WHERE quote_id=${quoteID} AND line_id=${lineID}`)
  ).rows[0];
  if (!link) return fail(503);
  if (link.team_id !== teamID) return fail();
  const r = validateQuoteV3Reference(link.definition);
  if (r.capabilityID !== link.capability_id) return fail(503);
  return { kind: r.subjectType, id: r.subjectID, team: teamID, capabilityID: r.capabilityID };
}

type Booking = {
  startsAt: string;
  endsAt: string;
  expiresAt: string;
  details: Record<string, unknown>;
};
export async function append(
  ctx: ResourceContext,
  cmd: ItemInput,
  capability: number,
  booking: Booking,
  now: string,
  phase: string,
  original: number | null,
  status: string,
) {
  const revision = cmd.expectedItemRevision + 1;
  const event = id(
    (await ctx.query(sql`SELECT nextval('delivery_arrangements_id_seq')::int AS id`)).rows[0].id,
  );
  await ctx.query(sql`INSERT INTO delivery_arrangements
    (id,item_id,revision,reservation_id,phase,starts_at,ends_at,expires_at,recorded_at,capability_id,details)
    VALUES(${event},${cmd.itemID},${revision},${original ?? event},${phase},${booking.startsAt},${booking.endsAt},
      ${booking.expiresAt},${now},${capability},${JSON.stringify(booking.details)}::jsonb)`);
  return { id: event, result: { revision, status } };
}

export async function reserveResources(p: Payload, user: CrmActor, raw: unknown) {
  const cmd = parse(reserveInput, raw);
  return resourceWrite(p, user, "reserve", cmd, async (ctx) => {
    const { history, line, subject } = await currentOrigin(ctx, user, cmd, "reserve");
    if (
      cmd.startsAt >= cmd.endsAt ||
      cmd.startsAt < line.serviceWindow.startsAt ||
      cmd.endsAt > line.serviceWindow.endsAt ||
      cmd.expiresAt > cmd.startsAt
    )
      return fail();
    const windows = await lockPools(ctx, subject, cmd.startsAt, cmd.endsAt);
    const now = await dbTime(ctx);
    if (
      cmd.expiresAt <= now ||
      (history &&
        history.phase !== "released" &&
        history.phase !== "pending" &&
        !(history.phase === "reserved" && history.expiresAt <= now))
    )
      return fail();
    const qualification = await qualify(ctx, subject, line, now);
    await checkCapacity(ctx, windows, cmd.startsAt, cmd.endsAt, now, null);
    const details = {
      location: cmd.location,
      customerConditions: cmd.customerConditions,
      qualification,
    };
    const event = await append(
      ctx,
      cmd,
      subject.capabilityID,
      { ...cmd, details },
      now,
      "reserved",
      null,
      "reserved",
    );
    for (const w of windows)
      await ctx.query(
        sql`INSERT INTO delivery_resource_slots(reservation_id,window_id) VALUES(${event.id},${w.windowID})`,
      );
    return event;
  });
}
export async function confirmArrangement(p: Payload, user: CrmActor, raw: unknown) {
  const cmd = parse(confirmInput, raw);
  return resourceWrite(p, user, "confirm", cmd, async (ctx) => {
    const { history: h, subject, line } = await currentOrigin(ctx, user, cmd, "confirm");
    if (
      h?.phase !== "reserved" ||
      cmd.validUntil < h.endsAt ||
      (subject.kind === "staff"
        ? cmd.source !== "verified-roster" ||
          cmd.executor !== line.responsibilitySnapshot.execution.name
        : cmd.source !== "written-provider")
    )
      return fail();
    const windows = await lockPools(ctx, subject, h.startsAt, h.endsAt);
    const now = await dbTime(ctx);
    if (h.expiresAt <= now || h.startsAt <= now) return fail();
    const qualification = await qualify(ctx, subject, line, now);
    if (!isDeepStrictEqual(qualification, h.details.qualification)) return fail();
    await checkCapacity(ctx, windows, h.startsAt, h.endsAt, now, h.reservationID);
    const payment = await paymentGate(ctx, cmd, now);
    const details = {
      ...h.details,
      qualification,
      source: cmd.source,
      reference: cmd.reference,
      executor: cmd.executor,
      validUntil: cmd.validUntil,
      payment,
    };
    return append(
      ctx,
      cmd,
      subject.capabilityID,
      { ...h, details },
      now,
      "confirmed",
      h.reservationID,
      payment.payment === "pending" ? "pending" : "ready",
    );
  });
}
type Origin = Awaited<ReturnType<typeof currentOrigin>>;
export async function checkActive(
  ctx: ResourceContext,
  cmd: ItemInput,
  h: NonNullable<Origin["history"]>,
  subject: Origin["subject"],
  line: Origin["line"],
  performedAt?: string,
) {
  const windows = await lockPools(ctx, subject, h.startsAt, h.endsAt);
  const now = await dbTime(ctx);
  // A report may wait for a lock past the booking end. Only an already-started
  // item may use its actual action time. New starts always use the database clock.
  const at = performedAt ?? now;
  if (
    at > now ||
    at < h.startsAt ||
    at >= h.endsAt ||
    typeof h.details.validUntil !== "string" ||
    h.details.validUntil <= at
  )
    return fail();
  const qualification = await qualify(ctx, subject, line, now);
  if (!isDeepStrictEqual(qualification, h.details.qualification)) return fail();
  await checkCapacity(ctx, windows, h.startsAt, h.endsAt, now, h.reservationID);
  const payment = await paymentGate(ctx, cmd, now, performedAt ? "work" : "start");
  if (payment.payment === "pending") return fail();
  return { now, qualification, payment };
}
export async function startItem(p: Payload, user: CrmActor, raw: unknown) {
  const cmd = parse(startInput, raw);
  return resourceWrite(p, user, "start", cmd, async (ctx) => {
    const { history: h, subject, line } = await currentOrigin(ctx, user, cmd, "start");
    if (h?.phase !== "confirmed") return fail();
    const { now, qualification, payment } = await checkActive(ctx, cmd, h, subject, line);
    const details = { ...h.details, qualification, payment };
    return append(
      ctx,
      cmd,
      subject.capabilityID,
      { ...h, details },
      now,
      "in-progress",
      h.reservationID,
      "in-progress",
    );
  });
}
export async function lockAllocated(ctx: ResourceContext, reservationID: number) {
  await ctx.query(sql`SELECT p.id FROM delivery_resource_pools p JOIN delivery_capacity_windows w ON w.pool_id=p.id
      JOIN delivery_resource_slots s ON s.window_id=w.id WHERE s.reservation_id=${reservationID} ORDER BY p.id FOR UPDATE OF p`);
}
export async function releaseResources(p: Payload, user: CrmActor, raw: unknown) {
  const cmd = parse(releaseInput, raw);
  return resourceWrite(p, user, "release", cmd, async (ctx) => {
    const { history: h, subject } = await currentOrigin(ctx, user, cmd, "release");
    if (!h || !["reserved", "confirmed", "in-progress"].includes(h.phase)) return fail();
    await lockAllocated(ctx, h.reservationID);
    const now = await dbTime(ctx);
    const details = { ...h.details, reason: cmd.reason };
    const phase = h.phase === "reserved" ? "released" : "paused";
    return append(
      ctx,
      cmd,
      subject.capabilityID,
      { ...h, details },
      now,
      phase,
      h.reservationID,
      phase === "released" ? "pending" : "paused",
    );
  });
}

export async function readArrangement(p: Payload, user: CrmActor, caseID: number, itemID: number) {
  return readDeliveryTransaction(p, async (req) => {
    const ctx = await resourceContext(p, req, user, true);
    const state = await arrangementInTransaction(ctx, user, caseID, itemID);
    const c = await p.findByID({ collection: "service-cases", id: caseID, req, depth: 0 });
    const source = (await deliveryEvidence(p, req, [c])).sources.get(caseID);
    if (!source?.existing) return fail(503);
    const contract = await effectiveContract(ctx, validateQuoteV3Stored(source.quote));
    const archived = contract.archived.has(itemID);
    if (!archived && !contract.paused.has(itemID)) return state;
    return {
      revision: state.revision,
      payment: state.payment,
      status: archived ? "cancelled" : "paused",
      arrangement: "unconfirmed",
      pauseAction: undefined,
    };
  });
}
export async function arrangementInTransaction(
  ctx: ResourceContext,
  user: CrmActor,
  caseID: number,
  itemID: number,
) {
  const { p, req } = ctx;
  await requireAccessTarget(p, ctx.actor, { kind: "service-case", id: id(caseID) }, req);
  const binding = (
    await ctx.query(
      sql`SELECT i.quote_id,i.line_id,b.quote_revision,b.contract_fingerprint FROM delivery_items i JOIN delivery_batches b ON b.id=i.batch_id
      WHERE i.service_case_id=${caseID} AND i.id=${id(itemID)}`,
    )
  ).rows[0];
  if (!binding) return fail(404);
  const h = await latest(ctx, itemID);
  const target = {
    caseID,
    itemID,
    quoteID: id(binding.quote_id),
    quoteRevision: id(binding.quote_revision),
    lineId: String(binding.line_id),
    contractFingerprint: String(binding.contract_fingerprint),
  };
  const { status, payment } = await effectiveArrangement(ctx, target, h, async (revision) => {
    const parent = await p.findByID({
      collection: "service-cases",
      id: caseID,
      req,
      depth: 0,
      select: { revision: true },
    });
    return currentOrigin(
      ctx,
      user,
      {
        ...target,
        expectedActorID: id(ctx.actor.id),
        expectedCaseRevision: parent.revision,
        expectedItemRevision: revision,
      },
      "read",
    );
  });
  const arrangement =
    status === "paused"
      ? "needs-replan"
      : h?.phase === "confirmed" || h?.phase === "in-progress"
        ? "confirmed"
        : status === "reserved"
          ? "reserved"
          : "unconfirmed";
  if (status === "paused") {
    if (await decisionBlocksExecution(ctx, itemID))
      return { revision: h?.revision ?? 1, status, payment, arrangement };
    const pauseAction =
      h?.phase === "paused"
        ? "resume"
        : h?.phase === "reserved"
          ? "release-reservation"
          : "record-pause";
    return { revision: h?.revision ?? 1, status, payment, arrangement, pauseAction };
  }
  return { revision: h?.revision ?? 1, status, payment, arrangement };
}

type History = Awaited<ReturnType<typeof latest>>;

// Caller has already checked the customer's case access and verified the frozen line.
// Do not create a synthetic staff actor or expose qualification/payment data.
export async function customerArrangementStatus(
  ctx: DeliveryContext,
  target: PaymentTarget,
  h: History,
  line: QuoteV3FrozenLine,
  amended?: ReturnType<typeof validateQuoteV3Reference>,
) {
  const { status } = await effectiveArrangement(ctx, target, h, async () => {
    const row = (
      await ctx.query(
        sql`SELECT i.team_id,c.stage FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id WHERE c.id=${target.caseID}`,
      )
    ).rows[0];
    if (!row?.team_id || !activeDeliveryStage(String(row.stage))) return fail();
    return {
      line,
      subject: await resourceSubject(ctx, target.quoteID, line.lineId, id(row.team_id), amended),
    };
  });
  return status;
}

async function effectiveArrangement(
  ctx: DeliveryContext,
  target: PaymentTarget,
  h: History,
  resolveOrigin: (revision: number) => Promise<{ subject: Subject; line: QuoteV3FrozenLine }>,
) {
  const now = await dbTime(ctx);
  let status = h?.phase ?? "pending";
  if ((h?.phase === "reserved" && h.expiresAt <= now) || h?.phase === "released")
    status = "pending";
  if (
    h &&
    ["reserved", "confirmed", "in-progress"].includes(h.phase) &&
    !(h.phase === "reserved" && h.expiresAt <= now)
  ) {
    try {
      const { subject, line } = await resolveOrigin(h.revision);
      const windows = await lockPools(ctx, subject, h.startsAt, h.endsAt);
      if (
        h.endsAt <= now ||
        !isDeepStrictEqual(await qualify(ctx, subject, line, now), h.details.qualification)
      )
        return fail();
      await checkCapacity(ctx, windows, h.startsAt, h.endsAt, now, h.reservationID);
    } catch (error) {
      if (!(error instanceof CrmError) || error.status !== 409) throw error;
      status = "paused";
    }
  }
  const { payment } = await paymentGate(
    ctx,
    target,
    now,
    h?.phase === "in-progress" ? "work" : "schedule",
  );
  if (status === "in-progress" && payment === "pending") status = "paused";
  if (status === "confirmed") status = payment === "pending" ? "pending" : "ready";
  return { status, payment };
}

/** Publish only the currently confirmed appointment, never roster evidence or release notes. */
export function publicSchedule(h: Awaited<ReturnType<typeof latest>>, status: string) {
  if (
    !h ||
    !["confirmed", "in-progress"].includes(h.phase) ||
    (h.phase === "confirmed" ? status !== "ready" : status !== "in-progress")
  )
    return null;
  const { location, customerConditions, executor } = h.details;
  if (
    typeof location !== "string" ||
    typeof customerConditions !== "string" ||
    typeof executor !== "string"
  )
    return fail(503);
  return { startsAt: h.startsAt, endsAt: h.endsAt, location, customerConditions, executor };
}
