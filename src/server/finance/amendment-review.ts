import { sql } from "@payloadcms/db-postgres";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { lifecycle } from "../delivery/amendment-actions";
import { frozenTerms, reviewedTerms } from "./terms-facts";
import { allocationSource } from "./allocation-source";
import { fail } from "./receipts";

export async function amendedReview(
  ctx: DeliveryContext,
  caseID: number,
  fingerprint: string,
  live: boolean,
) {
  const { rows } = await ctx.query(sql`SELECT e.id,e.amendment_id,e.staff_id,i.team_id AS team
 FROM delivery_amendment_events e JOIN service_cases c ON c.id=e.service_case_id JOIN inquiries i ON i.id=c.inquiry_id
 WHERE e.service_case_id=${caseID} AND e.status='approved' AND e.fingerprint=${fingerprint}`);
  if (!rows.length) return null;
  const row = rows[0];
  const amendmentID = Number(row.amendment_id);
  const stored = await lifecycle({ ...ctx, teamID: Number(row.team) }, caseID, amendmentID);
  const { material, draft } = stored;
  const finance = material.finance;
  if (!finance || material.fingerprint !== fingerprint) return fail(409);
  const t = await reviewedTerms(await frozenTerms(ctx, caseID, finance.termsID));
  if (live) {
    const current = await allocationSource(ctx, caseID);
    if (
      !current ||
      !["approved", "sent"].includes(stored.status) ||
      current.cancelled ||
      current.caseRevision !== draft.expectedCaseRevision ||
      current.termsID !== t.id ||
      current.digest !== finance.previousDigest ||
      current.version + 1 !== finance.version ||
      current.plan.effectiveFingerprint !== draft.previousFingerprint
    )
      return fail(409);
  }
  return {
    ...t,
    amendmentID,
    amendmentStatus: stored.status,
    expiresAt: material.proposal.expiresAt,
    event: Number(row.id),
    reviewer: Number(row.staff_id),
    creator: draft.expectedActorID,
    proposal: undefined,
    plan: finance.plan,
    version: finance.version,
    digest: finance.digest,
    binding: finance.jointDigest,
    priorPayees: finance.priorPayees,
    affected: finance.affected,
  };
}
