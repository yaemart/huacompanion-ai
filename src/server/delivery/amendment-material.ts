import { amendmentPlan } from "../finance/amendment-plan";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { parseQuoteV3Create } from "../../lib/quote-v3-input";
import {
  quoteContractFingerprintV3,
  validateQuoteV3Stored,
  quoteV3Shape,
} from "../../lib/quote-v3-contract";
import { catalogInstant } from "../../lib/quote-time";
import {
  validateQuoteV3PrivateBundle,
  requiredQuoteV3ReviewSets,
} from "../../lib/quote-v3-protocol";
import type { QuoteV3ReviewSets, QuoteV3FrozenLine, QuoteV3Stored } from "../../lib/quote-v3-types";
import type { CrmActor } from "../crm/access";
import {
  quoteCatalogContext,
  resolveQuoteCatalogInTransaction,
} from "../business/quote-v3-catalog";
import { verifyQuoteV3ReviewProof } from "../business/quote-v3-revalidate";
import type { ResourceContext } from "./resource-transaction";
import { id, parse, resourceFail as fail } from "./resource-contract";
import { deliveryEvidence } from "./pending-evidence";
import { latest, activeDeliveryStage } from "./resources";
import { deliveryClosed } from "./case-progress";
import { nativeDecisions } from "./decision-evidence";
import { workHistory } from "./execution";
import { dbTime } from "./capacity";
import { effectiveContract } from "./effective-contract";
import type { Draft } from "./amendment-contract";

function shared(
  q: Pick<
    QuoteV3Stored,
    "title" | "scope" | "terms" | "termsSource" | "included" | "excluded" | "currency"
  >,
) {
  const { title, scope, terms, termsSource, included, excluded, currency } = q;
  return { title, scope, terms, termsSource, included, excluded, currency };
}

// Only fresh lines enter catalog resolution. A retained line is copied from the signed original.
async function fresh(
  ctx: ResourceContext,
  user: CrmActor,
  cmd: Draft,
  base: QuoteV3Stored,
  amendmentID: number,
  signedDraft?: QuoteV3Stored | null,
) {
  const { p, req, actor } = ctx;
  if (!cmd.mapping.some((m) => "clientLineKey" in m)) {
    const { expiresAt } = parse(quoteV3Shape({ expiresAt: catalogInstant }), cmd.quote);
    const now = await dbTime(ctx);
    if (expiresAt <= now || Date.parse(expiresAt) - Date.parse(now) > 366 * 86400000) return fail();
    const required: QuoteV3ReviewSets = {
      responsibility: [],
      unknownCost: [],
      collection: [],
      priceAdjustment: [],
    };
    return {
      terms: shared(base),
      expiresAt,
      byKey: new Map<string, QuoteV3FrozenLine>(),
      bundle: null,
      required,
    };
  }
  const now = await dbTime(ctx);
  const intent = parse(
    (v) =>
      parseQuoteV3Create(
        v,
        signedDraft
          ? new Date(Date.parse(catalogInstant(cmd.quote.expiresAt)) - 366 * 86400000).toISOString()
          : now,
      ),
    {
      protocol: "quote-v3",
      action: "quote",
      caseID: cmd.caseID,
      expectedActorID: id(actor.id),
      expectedCaseRevision: cmd.expectedCaseRevision,
      operationKey: cmd.operationKey,
      quote: cmd.quote,
    },
  );
  if (
    intent.quote.currency !== base.currency ||
    intent.quote.expiresAt <= now ||
    intent.quote.lines.some((l) => l.serviceWindow.startsAt < now)
  )
    return fail();
  const resolved = await resolveQuoteCatalogInTransaction(
    p,
    user,
    intent,
    req,
    signedDraft ?? base,
  );
  const byKey = new Map<string, QuoteV3FrozenLine>();
  for (const [i, line] of resolved.quote.lines.entries()) {
    // The resolver allocates fresh IDs. Reuse the draft's IDs only for its own signed intent.
    if (signedDraft) {
      const frozen = signedDraft.lines[i];
      if (!frozen) return fail(503);
      line.lineId = frozen.lineId;
      resolved.lines[i].lineId = frozen.lineId;
    }
    byKey.set(intent.quote.lines[i].clientLineKey, line);
  }
  const header = { ...resolved.quote, id: amendmentID, revision: 1 };
  const quote = { ...header, contractFingerprint: quoteContractFingerprintV3(header) };
  const bundle = validateQuoteV3PrivateBundle({
    quote,
    teamID: resolved.teamID,
    lines: resolved.lines,
  });
  return {
    terms: shared(quote),
    expiresAt: quote.expiresAt,
    byKey,
    bundle,
    required: requiredQuoteV3ReviewSets(bundle),
  };
}

export async function assembleAmendment(
  ctx: ResourceContext,
  user: CrmActor,
  cmd: Draft,
  amendmentID: number,
  signedDraft?: QuoteV3Stored | null,
) {
  const { p, req, query, actor } = ctx;
  const scope = await quoteCatalogContext(
    p,
    user,
    { ...cmd, expectedActorID: id(actor.id) },
    req,
    true,
  );
  const c = await p.findByID({ collection: "service-cases", id: cmd.caseID, req, depth: 0 });
  if (!activeDeliveryStage(c.stage) || (await deliveryClosed(ctx, c.id))) return fail();
  const origin = (await deliveryEvidence(p, req, [c])).sources.get(c.id);
  if (!origin?.existing || origin.quote.reviewStatus !== "approved") return fail(503);
  const base = validateQuoteV3Stored(origin.quote);
  const effective = await effectiveContract(ctx, base);
  const currentBase = { ...base, ...effective.terms, totalMinor: effective.totalMinor };
  if (
    base.id !== cmd.quoteID ||
    base.revision !== cmd.quoteRevision ||
    base.contractFingerprint !== cmd.contractFingerprint ||
    cmd.previousFingerprint !== effective.fingerprint
  )
    return fail();
  await verifyQuoteV3ReviewProof(p, user, req, scope, base.id);
  const rows = (
    await query(
      sql`SELECT id,line_id FROM delivery_items WHERE batch_id=${origin.existing.batchID} ORDER BY id FOR UPDATE`,
    )
  ).rows;
  const current = new Map(
    rows
      .filter((row) => !effective.archived.has(id(row.id)))
      .map((row) => [id(row.id), String(row.line_id)]),
  );
  const decisions = await nativeDecisions(ctx, c.id);
  const { terms, expiresAt, byKey, bundle, required } = await fresh(
    ctx,
    user,
    cmd,
    currentBase,
    amendmentID,
    signedDraft,
  );
  const allAffected = !isDeepStrictEqual(shared(currentBase), terms);
  const newKeys = [...byKey.keys()];
  const lines = [];
  let count = effective.retained.length;
  for (const m of cmd.mapping) {
    const next = "clientLineKey" in m ? byKey.get(m.clientLineKey) : undefined;
    if ("clientLineKey" in m && (!next || !byKey.delete(m.clientLineKey))) return fail();
    const newMinor = next ? next.quantity * next.unitMinor : 0;
    if (m.action === "add") {
      lines.push({
        action: m.action,
        original: null,
        next: next!,
        retainedMinor: 0,
        cancelledMinor: 0,
        newMinor,
      });
      count++;
      continue;
    }
    if (current.get(m.itemID) !== m.lineId || !current.delete(m.itemID)) return fail();
    const original = effective.lines.get(m.itemID);
    if (!original) return fail(503);
    const h = await latest(ctx, m.itemID);
    const decision = decisions.get(m.itemID);
    const history = await workHistory(ctx, m.itemID, original);
    const originalMinor = original.quantity * original.unitMinor;
    const identity = { itemID: m.itemID, original };
    const stale =
      (h?.revision ?? 1) !== m.expectedItemRevision ||
      (decision?.sequence ?? 0) !== m.expectedDecisionRevision;
    if (stale && (signedDraft === undefined || m.action !== "keep")) return fail();
    if (m.action === "keep") {
      if (allAffected) return fail();
      // Sibling execution may advance; no mutable work totals are copied into an unchanged binding.
      lines.push({
        ...identity,
        action: m.action,
        next: original,
        retainedMinor: originalMinor,
        cancelledMinor: 0,
        newMinor: 0,
      });
      count++;
      continue;
    }
    if (
      (decision && decision.kind !== "continue") ||
      !history.remaining ||
      (h &&
        !["paused", "pending", "released"].includes(h.phase) &&
        !(h.phase === "reserved" && h.expiresAt <= (await dbTime(ctx))))
    )
      return fail();
    const scale = original.unit === "per-hour" ? 60 : 1;
    if (history.remaining % scale !== 0) return fail();
    const remaining = history.remaining / scale;
    if (next && (next.unit !== original.unit || next.quantity !== remaining)) return fail();
    const cancelledMinor = remaining * original.unitMinor;
    const retainedMinor = originalMinor - cancelledMinor;
    lines.push({
      ...identity,
      action: m.action,
      next: next ?? null,
      retainedMinor,
      cancelledMinor,
      newMinor,
      done: history.done,
      remaining: history.remaining,
      unit: history.unit,
      itemRevision: m.expectedItemRevision,
      decisionRevision: m.expectedDecisionRevision,
    });
    if (history.done) count++;
    if (next) count++;
  }
  if (
    current.size ||
    byKey.size ||
    count < 1 ||
    count > 30 ||
    cmd.mapping.every((m) => m.action === "keep")
  )
    return fail();
  const carried = effective.retained.reduce((n, l) => n + l.retainedMinor, 0);
  const totalMinor = lines.reduce((n, l) => n + l.retainedMinor + l.newMinor, carried);
  if (!Number.isSafeInteger(totalMinor) || totalMinor > 1000000000) return fail();
  const proposal = {
    caseID: c.id,
    quoteID: base.id,
    quoteRevision: base.revision,
    contractFingerprint: base.contractFingerprint,
    previousFingerprint: cmd.previousFingerprint,
    amendmentID,
    terms,
    expiresAt,
    allAffected,
    lines,
    ...(effective.retained.length ? { retained: effective.retained } : {}),
    previousTotalMinor: effective.totalMinor,
    totalMinor,
    deltaMinor: totalMinor - effective.totalMinor,
  };
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(["delivery-amendment-v1", proposal]))
    .digest("hex");
  const finance = await amendmentPlan(
    ctx,
    c.id,
    cmd.previousFingerprint,
    fingerprint,
    totalMinor,
    lines,
    bundle,
    newKeys,
    "paymentPlan" in cmd ? cmd.paymentPlan : undefined,
  );
  return {
    ...(finance ? { finance } : {}),
    batchID: origin.existing.batchID,
    teamID: scope.teamID,
    proposal,
    fingerprint,
    bundle,
    required,
  };
}
export type AmendmentMaterial = Awaited<ReturnType<typeof assembleAmendment>>;
