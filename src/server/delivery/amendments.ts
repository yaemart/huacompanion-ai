import type { Payload } from "payload";
import { isManager } from "../../cms/access";
import type { CrmActor } from "../crm/access";
import { quoteReviewLines } from "../business/quote-v3-projection";
import { readDeliveryTransaction } from "./transaction";
import { id, parse } from "./resource-contract";
import { draftInput } from "./amendment-contract";
import { amendmentContext, writeAmendment } from "./amendment-store";
import { lifecycle } from "./amendment-actions";
import { assembleAmendment } from "./amendment-material";

export async function draftAmendment(p: Payload, user: CrmActor, raw: unknown) {
  const cmd = parse(draftInput, raw);
  return writeAmendment(p, user, cmd, async (ctx, amendmentID) => ({
    material: await assembleAmendment(ctx, user, cmd, amendmentID),
    prior: null,
  }));
}

export async function readAmendment(
  p: Payload,
  user: CrmActor,
  caseID: number,
  amendmentID: number,
) {
  return readDeliveryTransaction(p, async (req) => {
    const ctx = await amendmentContext(p, user, req, caseID, true);
    const { material, revision, status, entries, draft } = await lifecycle(
      ctx,
      caseID,
      id(amendmentID),
    );
    const current = await p.findByID({
      collection: "service-cases",
      id: caseID,
      select: { revision: true },
      depth: 0,
      req,
    });
    const review = isManager(ctx.actor)
      ? {
          ...(material.finance ? { finance: material.finance } : {}),
          required: material.required,
          lines: material.bundle ? quoteReviewLines(material.bundle) : [],
          costs: material.bundle?.lines.map((l) => ({ lineId: l.lineId, cost: l.cost })) ?? [],
          reason: draft.reason,
          createdBy: draft.expectedActorID,
          decision: entries.find((e) => e.cmd.action === "review")?.cmd ?? null,
        }
      : undefined;
    return {
      ...material.proposal,
      caseRevision: current.revision,
      fingerprint: material.fingerprint,
      status,
      revision,
      ...(review ? { review } : {}),
    };
  });
}
