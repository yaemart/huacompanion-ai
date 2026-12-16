import type { Payload, PayloadRequest, Where } from "payload";
import type { ServiceCase } from "../../../payload-types";
import { inquiryScope } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { itemizationStates } from "../../lib/delivery-contract";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { readDeliveryTransaction } from "./transaction";
import { deliveryPageStates, type DeliveryState } from "./pending-evidence";

const badQuery = (): never => {
  throw new CrmError("交付查询参数无效", 400);
};
const states = [...itemizationStates, "legacy-review", "all"] as const;
type Filter = (typeof states)[number];

function positive(value: string, max = 2147483647) {
  if (!/^[1-9]\d*$/.test(value) || Number(value) > max) return badQuery();
  return Number(value);
}
export function parseDeliveryQuery(params: URLSearchParams) {
  for (const key of params.keys())
    if (
      params.getAll(key).length !== 1 ||
      !["caseID", "state", "cursor", "limit", "sort"].includes(key)
    )
      badQuery();
  if (params.has("caseID")) {
    if (params.size !== 1) badQuery();
    return { kind: "detail" as const, caseID: positive(params.get("caseID")!) };
  }
  const state = states.find((s) => s === (params.get("state") ?? "pending"));
  const sort = params.get("sort") ?? "asc";
  if (!state || (sort !== "asc" && sort !== "desc")) return badQuery();
  return {
    kind: "list" as const,
    state,
    sort,
    limit: positive(params.get("limit") ?? "25", 100),
    cursor: params.has("cursor") ? positive(params.get("cursor")!) : null,
  } as const;
}

async function scopeFor(p: Payload, user: CrmActor, req: PayloadRequest): Promise<Where> {
  const staff = await currentNativeActor(p, user, req);
  const scope = inquiryScope(staff, "inquiry.");
  return scope === true ? {} : scope || { id: { equals: -1 } };
}
const select = { title: true, revision: true, acceptedQuote: true } as const;
export async function readItemizationState(p: Payload, user: CrmActor, caseID: number) {
  return readDeliveryTransaction(p, async (req) => {
    const scope = await scopeFor(p, user, req);
    const c = await p.db.findOne<ServiceCase>({
      collection: "service-cases",
      where: { and: [scope, { id: { equals: caseID } }] },
      req,
      select,
    });
    if (!c) throw new CrmError("服务单不可用", 404);
    const [row] = await deliveryPageStates(p, req, [c]);
    return row;
  });
}

export async function listPendingDeliveries(
  p: Payload,
  user: CrmActor,
  filter: { state: Filter; sort: "asc" | "desc"; limit: number },
  cursor: number | null,
) {
  return readDeliveryTransaction(p, async (req) => {
    const scope = await scopeFor(p, user, req);
    const ascending = filter.sort === "asc";
    let scanned: number | undefined;
    let total = 0;
    const rows: { caseID: number; title: string; caseRevision: number; state: DeliveryState }[] =
      [];
    // Count after signature and row verification. Keep only one result page plus its lookahead.
    for (;;) {
      const range: Where =
        scanned === undefined
          ? {}
          : { id: ascending ? { greater_than: scanned } : { less_than: scanned } };
      const page = await p.db.find<ServiceCase>({
        collection: "service-cases",
        where: { and: [scope, range] },
        req,
        select,
        sort: ascending ? "id" : "-id",
        limit: 64,
      });
      if (!page.docs.length) break;
      for (const row of await deliveryPageStates(p, req, page.docs)) {
        if (row.state === "unconfirmed" || (filter.state !== "all" && row.state !== filter.state))
          continue;
        total++;
        if (
          rows.length <= filter.limit &&
          (cursor === null || (ascending ? row.caseID > cursor : row.caseID < cursor))
        )
          rows.push(row);
      }
      scanned = page.docs.at(-1)!.id;
      if (!page.hasNextPage) break;
    }
    const more = rows.length > filter.limit;
    if (more) rows.pop();
    return { rows, total, nextCursor: more ? rows.at(-1)!.caseID : null };
  });
}
