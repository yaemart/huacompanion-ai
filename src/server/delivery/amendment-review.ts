import { isDeepStrictEqual } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { isAdmin } from "../../cms/access";
import type { CrmActor } from "../crm/access";
import { confirmsQuoteV3ReviewSets } from "../../lib/quote-v3-protocol";
import { parse, resourceFail as fail } from "./resource-contract";
import { submitInput, reviewInput } from "./amendment-contract";
import { history, writeAmendment } from "./amendment-store";
import { assembleAmendment } from "./amendment-material";

function advance(
  p: Payload,
  user: CrmActor,
  cmd: ReturnType<typeof submitInput> | ReturnType<typeof reviewInput>,
) {
  return writeAmendment(p, user, cmd, async (ctx, amendmentID) => {
    const stored = await history(ctx, cmd.caseID, amendmentID);
    const { draft, material } = stored;
    if (
      stored.revision !== cmd.expectedRevision ||
      material.fingerprint !== cmd.fingerprint ||
      cmd.previousFingerprint !== draft.previousFingerprint ||
      cmd.contractFingerprint !== draft.contractFingerprint ||
      cmd.quoteID !== draft.quoteID ||
      cmd.quoteRevision !== draft.quoteRevision ||
      cmd.expectedCaseRevision !== draft.expectedCaseRevision
    )
      return fail();
    const slot = (
      await ctx.query(
        sql`SELECT amendment_id FROM delivery_amendment_slots WHERE service_case_id=${cmd.caseID} FOR UPDATE`,
      )
    ).rows[0];
    if (cmd.action === "submit") {
      if (ctx.actor.id !== draft.expectedActorID) return fail(403);
      if (stored.status !== "draft" || slot) return fail();
    } else {
      if (stored.status !== "pending" || slot?.amendment_id !== amendmentID) return fail();
      const self = ctx.actor.id === draft.expectedActorID;
      if (self !== cmd.selfReview || (self && !isAdmin(ctx.actor))) return fail(403);
      if (cmd.decision === "rejected") {
        for (const key of [
          "responsibility",
          "priceAdjustment",
          "collection",
          "unknownCost",
        ] as const)
          if (cmd.confirmations[key].some((line) => !material.required[key].includes(line)))
            return fail();
        return stored;
      }
      if (!confirmsQuoteV3ReviewSets(cmd.confirmations, material.required)) return fail();
    }
    const ids = material.bundle?.quote.lines.map((line) => line.lineId) ?? [];
    const fresh = await assembleAmendment(ctx, user, draft, amendmentID, ids);
    if (!isDeepStrictEqual(fresh, material)) return fail();
    return stored;
  });
}
export async function submitAmendment(p: Payload, user: CrmActor, raw: unknown) {
  return advance(p, user, parse(submitInput, raw));
}
export async function reviewAmendment(p: Payload, user: CrmActor, raw: unknown) {
  return advance(p, user, parse(reviewInput, raw));
}
