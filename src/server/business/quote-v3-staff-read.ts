import type { Payload } from "payload";
import { CrmError } from "../../lib/crm";
import { catalogInstant } from "../../lib/catalog-pricing";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { requireAccessTarget } from "../customer/access-auth";
import { frozenStaffContract, readProjectionRows } from "./quote-v3-projection";
import { quoteV3Transaction } from "./quote-v3-transaction";
import { allowsQuoteV3SubmissionAndSend } from "../../lib/business";

import { isAdmin, isManager, relationID } from "../../cms/access";

export async function readFrozenStaffContracts(p: Payload, user: CrmActor, query: URLSearchParams) {
  const scopeOnly = query.get("resource") === "quote-scope";
  const actor = query.get("expectedActorID") ?? "";
  const id = query.get("id") ?? "";
  const validID = (s: string) => /^[1-9]\d*$/.test(s) && Number(s) <= 2147483647;
  if (
    query.size !== 3 ||
    (!scopeOnly && query.get("resource") !== "frozen-quotes") ||
    !validID(actor) ||
    !validID(id)
  )
    throw new CrmError("查询无效", 400);
  const caseID = Number(id);
  return quoteV3Transaction(
    p,
    async (req) => {
      const native = await currentNativeActor(p, user, req);
      if (native.id !== Number(actor)) throw new CrmError("员工身份已变化", 403);
      const target = await requireAccessTarget(
        p,
        native,
        { kind: "service-case", id: caseID },
        req,
      );
      if (!target.teamID) throw new CrmError("服务单不可用", 404);
      if (scopeOnly)
        return {
          actorID: native.id,
          caseID,
          teamID: target.teamID,
          manager: isManager(native),
          admin: isAdmin(native),
        };
      const rows = await readProjectionRows(
        p,
        "service-quotes",
        {
          and: [{ serviceCase: { equals: caseID } }, { lineFormat: { equals: 3 } }],
        },
        req,
      );
      const quotes = rows.map((q) => ({
        ...frozenStaffContract(q),
        isAuthor: relationID(q.createdBy) === native.id,
        updatedAt: catalogInstant(q.updatedAt),
      }));
      if (quotes.some((q) => q.serviceCase !== caseID)) throw new CrmError("报价读取不可用", 503);
      const serviceCase = await p.findByID({
        collection: "service-cases",
        id: caseID,
        depth: 0,
        select: { revision: true, stage: true },
        req,
      });
      const finance = await (
        await import("../finance/staff-terms")
      ).staffTerms(p, req, user, caseID, target.teamID);
      const quotingStage = allowsQuoteV3SubmissionAndSend(serviceCase.stage);
      return {
        actorID: native.id,
        caseID,
        teamID: target.teamID,
        caseRevision: serviceCase.revision,
        ...(finance && { finance }),
        canSubmitReview: quotingStage,
        canSend: quotingStage,
        admin: isAdmin(native),
        manager: isManager(native),
        quotes,
      };
    },
    { readOnly: true },
  );
}
export type StaffFrozenContracts = Extract<
  Awaited<ReturnType<typeof readFrozenStaffContracts>>,
  { quotes: unknown[] }
>;
