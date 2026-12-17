import { createHash, createHmac } from "node:crypto";
import type { Payload, Where } from "payload";
import type { ServiceCase, ServiceQuote } from "../../../payload-types";
import { inquiryScope, relationID } from "../../cms/access";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { CrmError } from "../../lib/crm";
import { quoteCatalogContext } from "../business/quote-v3-catalog";
import { verifyQuoteV3ReviewProof } from "../business/quote-v3-revalidate";
import { deliveryEvidence } from "./pending-evidence";
import { readDeliveryTransaction } from "./transaction";
import { resourceFail as fail, id, parse } from "./resource-contract";
import {
  quoteV3Digest,
  quoteV3Shape,
  quoteV3Integer,
  quoteV3UUID,
} from "../../lib/quote-v3-contract";

const checkpoint = quoteV3Shape({ after: id, through: id, seal: quoteV3Digest });
type Checkpoint = ReturnType<typeof checkpoint>;

function locate(q: ServiceQuote) {
  if (!Array.isArray(q.lines) || !q.lines.length) return [];
  const keys = q.lines.map((line) => {
    if (!line || typeof line !== "object" || !("lineId" in line)) return null;
    try {
      return quoteV3UUID(line.lineId);
    } catch {
      return null;
    }
  });
  const occurrences = Map.groupBy(keys, (key) => key);
  return q.lines.map((line, index) => {
    const key = keys[index];
    const lineId = key && occurrences.get(key)?.length === 1 ? key : null;
    const digest = createHash("sha256")
      .update(JSON.stringify([q.serviceCase, q.id, q.revision, index, line]))
      .digest("hex");
    return { position: index + 1, lineId, digest };
  });
}

// A bounded, read-only inventory. Resume by the last scanned parent even on empty result pages.
// This checkpoint never confers write authority. Itemization rechecks the original signed contract.
export async function previewDeliveryUpgrade(
  p: Payload,
  user: CrmActor,
  limit: number,
  raw?: unknown,
) {
  const size = parse(quoteV3Integer(100), limit);
  const resume = raw === undefined ? null : parse(checkpoint, raw);
  return readDeliveryTransaction(p, async (req) => {
    const staff = await currentNativeActor(p, user, req);
    const access = inquiryScope(staff, "inquiry.");
    const scope: Where = access === true ? {} : access || { id: { equals: -1 } };
    const seal = (after: number, through: number) =>
      createHmac("sha256", p.secret)
        .update(
          JSON.stringify([
            "delivery-preview-v1",
            process.env.HUA_DELIVERY_STORAGE_RUN_ID,
            staff.id,
            relationID(staff.team),
            scope,
            after,
            through,
          ]),
        )
        .digest("hex");
    if (resume && resume.seal !== seal(resume.after, resume.through)) return fail(400);
    const through =
      resume?.through ??
      (
        await p.db.find<ServiceCase>({
          collection: "service-cases",
          where: scope,
          sort: "-id",
          limit: 1,
          req,
          select: { id: true },
        })
      ).docs[0]?.id ??
      0;
    const page = await p.db.find<ServiceCase>({
      collection: "service-cases",
      req,
      sort: "id",
      limit: size,
      where: {
        and: [
          scope,
          { id: { greater_than: resume?.after ?? 0 } },
          { id: { less_than_equal: through } },
        ],
      },
      select: { acceptedQuote: true, title: true, revision: true },
    });
    const counts = { eligible: 0, review: 0, rejected: 0, itemized: 0 };
    if (!page.docs.length) return { rows: [], counts, next: null };
    const { states, sources, legacy } = await deliveryEvidence(p, req, page.docs);
    const rows = [];
    for (const row of states) {
      if (row.state === "unconfirmed") continue;
      const q = sources.get(row.caseID)?.quote ?? legacy.get(row.caseID);
      const lines = q ? locate(q) : [];
      let state: keyof typeof counts = "rejected";
      if (q && lines.length) {
        if (row.state === "legacy-review") state = "review";
        else if (q.reviewStatus === "approved") {
          // Use the original approval bundle, including its private references. Never reprice.
          const context = await quoteCatalogContext(
            p,
            user,
            {
              expectedActorID: staff.id,
              caseID: row.caseID,
              expectedCaseRevision: row.caseRevision,
            },
            req,
          );
          try {
            await verifyQuoteV3ReviewProof(p, user, req, context, q.id);
            state = row.state === "itemized" ? "itemized" : "eligible";
          } catch (error) {
            // Unverifiable approval affects this case only. Propagate access and scope errors.
            if (!(error instanceof CrmError) || error.status !== 503) throw error;
          }
        }
      }
      counts[state]++;
      rows.push({
        caseID: row.caseID,
        caseRevision: row.caseRevision,
        quoteID: q?.id ?? null,
        quoteRevision: q?.revision ?? null,
        state,
        lines,
      });
    }
    const after = page.docs.at(-1)?.id;
    const next: Checkpoint | null =
      after && page.hasNextPage ? { after, through, seal: seal(after, through) } : null;
    return { rows, counts, next };
  });
}
