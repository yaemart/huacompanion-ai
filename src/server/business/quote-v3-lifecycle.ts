import { checkJointIntent, requireApprovedTerms } from "../finance/terms";
import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import type { ServiceCase, ServiceQuote } from "../../../payload-types";
import type {
  QuoteV3StaffCommand,
  QuoteV3StaffResult,
  QuoteV3Stored,
} from "../../lib/quote-v3-types";
import { allowedTransition, allowsQuoteV3SubmissionAndSend } from "../../lib/business";
import { quoteV3Integer } from "../../lib/quote-v3-contract";
import { relationID } from "../../cms/access";
import type { CrmActor } from "../crm/access";
import { executeSQL } from "../db-types";
import { enqueueWorkflowEvent } from "../workflow/service";
import { quoteCatalogContext, quoteCatalogFail as fail } from "./quote-v3-catalog";
import { readQuoteV3Stored } from "./quote-v3-storage";
import { revalidateQuoteV3Review, verifyQuoteV3ReviewProof } from "./quote-v3-revalidate";
import { writeQuoteV3Receipt } from "./quote-v3-receipts";

export async function lifecycleQuoteV3(
  p: Payload,
  user: CrmActor,
  intent: QuoteV3StaffCommand,
  req: PayloadRequest,
): Promise<QuoteV3StaffResult> {
  try {
    if (intent.action !== "send" && intent.action !== "withdraw" && intent.action !== "stage")
      return fail();
    const scope = await quoteCatalogContext(p, user, intent, req, true);
    // A normal lifecycle command cannot replace the contract or reset delivery arrangements.
    const batches = await executeSQL(
      p,
      await req.transactionID!,
      sql`SELECT 1 FROM delivery_batches WHERE service_case_id=${scope.caseID} LIMIT 1`,
    );
    const c = await p.findByID({ collection: "service-cases", id: scope.caseID, depth: 0, req });
    if (
      batches.rows.length &&
      (intent.action !== "withdraw" || relationID(c.latestQuote) === intent.quote)
    )
      return fail(409);
    if (!Number.isSafeInteger(c.revision + 1)) return fail(409);
    let q: QuoteV3Stored | null = null;
    let payment: Awaited<ReturnType<typeof checkJointIntent>> = null;
    let meta: ServiceQuote | null = null;
    if (intent.action !== "stage") {
      meta = await p.db.findOne<ServiceQuote>({
        collection: "service-quotes",
        where: { id: { equals: intent.quote } },
        select: {
          id: true,
          serviceCase: true,
          lineFormat: true,
          updatedAt: true,
          status: true,
          reviewStatus: true,
        },
        req,
      });
      if (!meta || meta.lineFormat !== 3 || relationID(meta.serviceCase) !== c.id) return fail(404);
      if (meta.updatedAt !== intent.expectedQuoteUpdatedAt) return fail(409);
      q = await readQuoteV3Stored(p, req, meta.id);
    }
    const updates = new Map<number, ServiceQuote["status"]>();
    let change: Partial<ServiceCase> = {};
    if (intent.action === "send") {
      if (!q || !meta) return fail();
      if (
        !allowsQuoteV3SubmissionAndSend(c.stage) ||
        meta.status !== "draft" ||
        meta.reviewStatus !== "approved" ||
        Date.parse(q.expiresAt) <= Date.now()
      )
        return fail(409);
      await verifyQuoteV3ReviewProof(p, user, req, scope, q.id);
      payment = await checkJointIntent(p, req, q, intent.jointDigest);

      const used = (
        await executeSQL(
          p,
          (await req.transactionID)!,
          sql`
        SELECT EXISTS(SELECT 1 FROM service_quote_v3_receipts
        WHERE quote_id=${q.id} AND record->>'action'='send') used`,
        )
      ).rows[0].used;
      if (used !== false) return fail();
      await revalidateQuoteV3Review(
        p,
        user,
        req,
        scope,
        q.id,
        intent.expectedQuoteUpdatedAt,
        intent.operationKey,
        "approved",
      );
      const old = await p.find({
        collection: "service-quotes",
        where: {
          and: [{ serviceCase: { equals: c.id } }, { status: { in: ["sent", "accepted"] } }],
        },
        select: { status: true },
        limit: 101,
        depth: 0,
        req,
      });
      if (old.totalDocs > 100 || old.docs.length !== old.totalDocs) return fail();
      for (const row of old.docs) updates.set(row.id, "superseded");
      updates.set(q.id, "sent");
      change = {
        latestQuote: q.id,
        acceptedQuote: null,
        stage: "awaiting-confirmation",
        resourceConfirmed: false,
        scheduledAt: null,
        publicArrangement: "",
        internalArrangement: "",
        provider: null,
      };
    } else if (intent.action === "withdraw") {
      if (!q || !meta) return fail();
      if (!["draft", "sent"].includes(meta.status)) return fail(409);
      if (batches.rows.length && meta.status !== "draft") return fail(409);
      updates.set(q.id, "withdrawn");
      if (relationID(c.latestQuote) === q.id)
        change = { latestQuote: null, stage: "quoting", resourceConfirmed: false };
    } else if (intent.action === "stage") {
      const entered = await p.db.findOne({
        collection: "service-quotes",
        where: { and: [{ serviceCase: { equals: c.id } }, { lineFormat: { equals: 3 } }] },
        select: { id: true },
        req,
      });
      if (
        !entered ||
        !allowedTransition(c.stage, intent.stage, !!c.acceptedQuote, !!c.resourceConfirmed)
      )
        return fail(409);
      if (c.latestQuote) {
        const latest = await p.db.findOne<ServiceQuote>({
          collection: "service-quotes",
          where: {
            and: [{ id: { equals: relationID(c.latestQuote) } }, { serviceCase: { equals: c.id } }],
          },
          select: { id: true, status: true },
          req,
        });
        if (!latest) return fail();
        if (latest.status === "sent") updates.set(latest.id, "withdrawn");
      }
      change = { stage: intent.stage, resourceConfirmed: false };
      if (intent.stage !== "paused")
        Object.assign(change, { latestQuote: null, acceptedQuote: null });
    } else return fail();
    const at = new Date(
      Math.max(Date.now(), Date.parse(c.updatedAt) + 1, meta ? Date.parse(meta.updatedAt) + 1 : 0),
    ).toISOString();
    if (intent.action === "send" && (!q || Date.parse(at) >= Date.parse(q.expiresAt)))
      return fail(409);
    for (const [id, status] of updates) {
      await executeSQL(
        p,
        (await req.transactionID)!,
        sql`SELECT set_config('hua.quote_v3_write','on',true)`,
      );
      if (status === "sent" && payment)
        await requireApprovedTerms(payment.ctx, c.id, payment.q.contractFingerprint);
      await p.db.updateOne({
        collection: "service-quotes",
        id,
        req,
        data: { status, updatedAt: at, ...(status === "sent" ? { sentAt: at } : {}) },
      });
    }
    await p.db.updateOne({
      collection: "service-cases",
      id: c.id,
      req,
      data: { ...change, revision: c.revision + 1, updatedAt: at },
    });
    const event = await p.db.create({
      collection: "service-events",
      req,
      data: {
        serviceCase: c.id,
        dedupe: `quote-v3:staff:${scope.actorID}:${intent.operationKey}`,
        action: intent.action,
        actor: scope.actorID,
        reason: null,
        createdAt: at,
        updatedAt: at,
        detail: {
          protocol: "quote-v3",
          quote: q?.id ?? null,
          quoteRevision: q?.revision ?? null,
          contractFingerprint: q?.contractFingerprint ?? null,
          code:
            intent.action === "stage"
              ? intent.stage
              : intent.action === "send"
                ? "sent"
                : "withdrawn",
        },
      },
    });
    const inquiry = await p.findByID({
      collection: "inquiries",
      id: relationID(c.inquiry)!,
      depth: 0,
      req,
    });
    if (
      intent.action !== "withdraw" ||
      meta?.status === "sent" ||
      relationID(c.latestQuote) === q?.id
    )
      await enqueueWorkflowEvent(
        p,
        {
          key: `business:${event.id}`,
          type: intent.action === "send" ? "quote-sent" : "case-stage",
          inquiry: inquiry.id,
          serviceCase: c.id,
          recipient: relationID(inquiry.owner),
          title: `服务单 #${c.id} · ${intent.action}`,
          dueAt: intent.action === "send" ? q?.expiresAt : undefined,
        },
        req,
      );
    const eventID = quoteV3Integer(2147483647)(event.id);
    const result: QuoteV3StaffResult = q
      ? { case: c.id, quote: q.id, quoteRevision: q.revision, eventID }
      : { case: c.id, quote: null, quoteRevision: null, eventID };
    await writeQuoteV3Receipt(
      p,
      user,
      JSON.stringify(intent),
      result,
      req,
      "reason" in intent ? intent.reason : undefined,
    );
    return result;
  } catch (error) {
    const status = error && typeof error === "object" ? Reflect.get(error, "status") : undefined;
    return fail([400, 401, 403, 404, 409, 503].includes(status) ? status : 503);
  }
}
