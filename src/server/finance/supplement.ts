import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { isManager } from "../../cms/access";
import { digestCommand } from "../../lib/finance/digest";
import { financeReceipt } from "../../lib/finance/protocol";
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import { requireAccessTarget } from "../customer/access-auth";
import { quoteCatalogContext } from "../business/quote-v3-catalog";
import { verifyQuoteV3ReviewProof } from "../business/quote-v3-revalidate";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { financePersonID } from "./identity";
import { fail } from "./receipts";
import { historicalContract } from "./historical";
import { freezeSupplement, frozenTerms, recordTermsReview, reviewedTerms } from "./terms-facts";
import { withTermReceipt, type Proposal } from "./term-receipts";

function result(key: string, id: number, version: number) {
  return financeReceipt({
    action: "submit-terms",
    operationKey: key,
    objectID: id,
    revision: version,
    resultCode: "recorded",
  });
}

export async function existingProposal(
  ctx: DeliveryContext,
  user: CrmActor,
  key: string,
  input?: Proposal,
) {
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  if (input && input.expectedActorID !== actor.id) return fail(403);
  const { rows } = await ctx.query(sql`SELECT t.id,t.case_id FROM finance_events e
    LEFT JOIN finance_supplements s ON s.event_id=e.id LEFT JOIN finance_terms t ON s.terms_id=t.id
    WHERE e.staff_id=${actor.id} AND e.operation_key=${key}`);
  if (!rows.length) return null;
  if (!rows[0].id) return input ? fail(409) : null;
  if (!isManager(actor)) return fail(403);
  const caseID = Number(rows[0].case_id);
  const access = await requireAccessTarget(
    ctx.p,
    actor,
    { kind: "service-case", id: caseID },
    ctx.req,
  );
  const t = await reviewedTerms(await frozenTerms(ctx, caseID, Number(rows[0].id)));
  if (!t.proposal || t.teamID !== access.teamID || t.proposal.expectedActorID !== actor.id)
    return fail(404);
  if (input && digestCommand(input) !== digestCommand(t.proposal)) return fail(409);
  return result(key, t.id, t.version);
}

export function submitSupplement(p: Payload, user: CrmActor, cmd: Proposal) {
  return withTermReceipt(
    p,
    (ctx) => existingProposal(ctx, user, cmd.operationKey, cmd),
    async (ctx) => {
      const scope = await quoteCatalogContext(p, user, cmd, ctx.req, true);
      if (!scope.manager) return fail(403);
      await financePersonID(ctx, cmd.expectedActorID);
      const { q } = await historicalContract(ctx, cmd.terms, cmd.expectedCaseRevision);
      const { rows } =
        await ctx.query(sql`SELECT reviewer_id,review_event_id FROM service_quote_v3_review_proofs
      WHERE quote_id=${q.id} AND record->>'decision'='approved'`);
      if (rows.length !== 1) return fail(503);
      const event = Number(rows[0].review_event_id);
      await verifyQuoteV3ReviewProof(p, user, ctx.req, scope, q.id, event);
      const t = await freezeSupplement(ctx, q, cmd);
      // Link the immutable original approval. The new payment approval is a separate event.
      await recordTermsReview(t, Number(rows[0].reviewer_id), event);
      return result(cmd.operationKey, t.id, t.version);
    },
  );
}
