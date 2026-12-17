import type { Payload } from "payload";
import { relationID } from "../../cms/access";
import type { CrmActor } from "../crm/access";
import { requireAccessTarget } from "../customer/access-auth";
import { validateQuoteV3Stored } from "../../lib/quote-v3-contract";
import { readDeliveryTransaction } from "./transaction";
import { resourceContext } from "./resource-transaction";
import { deliveryEvidence } from "./pending-evidence";
import { progress } from "./case-progress";
import { latest, publicSchedule } from "./resources";
import { resourceFail as fail } from "./resource-contract";

export function staffDeliveryWorkspace(p: Payload, user: CrmActor, caseID: number) {
  return readDeliveryTransaction(p, async (req) => {
    const ctx = await resourceContext(p, req, user, true);
    await requireAccessTarget(p, ctx.actor, { kind: "service-case", id: caseID }, req);
    const c = await p.findByID({ collection: "service-cases", id: caseID, req, depth: 0 });
    const evidence = await deliveryEvidence(p, req, [c]);
    if (evidence.unverifiable.has(caseID)) return fail(503);
    const source = evidence.sources.get(caseID);
    const base = { caseID, caseRevision: c.revision, actorID: ctx.actor.id, title: c.title };
    if (!source || source.quote.reviewStatus !== "approved")
      return { ...base, state: "review" as const };
    if (!source.existing) {
      const q = validateQuoteV3Stored(source.quote);
      const inquiry = await p.findByID({
        collection: "inquiries",
        id: relationID(c.inquiry)!,
        req,
        depth: 0,
      });
      const canItemize = relationID(inquiry.owner) === ctx.actor.id;
      const target = {
        protocol: "delivery-itemize-v1",
        caseID,
        quoteID: q.id,
        quoteRevision: q.revision,
        contractFingerprint: q.contractFingerprint,
        expectedActorID: ctx.actor.id,
        expectedCaseRevision: c.revision,
      };
      return {
        ...base,
        state: "pending" as const,
        canItemize,
        target: canItemize ? target : null,
        lines: q.lines,
      };
    }
    const { view, effective } = await progress(ctx, user, caseID);
    const items = [];
    for (const item of view.items) {
      const line = effective.lines.get(item.itemID);
      if (!line) return fail(503);
      const schedule = publicSchedule(await latest(ctx, item.itemID), item.status);
      items.push({ ...item, line, schedule });
    }
    return {
      ...base,
      state: "itemized" as const,
      readOnly: view.readOnly,
      stage: view.stage,
      items,
    };
  });
}
