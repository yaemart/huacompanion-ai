import type { CollectionSlug, Payload, Where } from "payload";
import type { ServiceCase } from "../../../payload-types";
import { relationID } from "../../cms/access";
import { publicQuote } from "../../lib/business";
import { parseAccessPage, type AccessPage, type PageQuery } from "../../lib/customer-access";
import { ContentError } from "../content/service";
import type { CustomerIdentity } from "./service";
import type { TxReq } from "./access-types";
import { currentAccessCustomer } from "./access-auth";
import { accessTrack, hasBusinessCapability } from "./access-read";
import { accessTransaction } from "./access-transaction";
export type AccessCaseView = Pick<ServiceCase, "id" | "title" | "stage" | "revision"> & {
  inquiryReference: string;
  customerSummary: string;
  scheduledAt: string | null;
  publicArrangement: string;
  latestQuote: number | null;
  capabilities: { view: true; confirmQuote: boolean };
};
export type AccessQuoteView = ReturnType<typeof publicQuote> & { updatedAt: string };
export async function accessRows<S extends CollectionSlug>(
  p: Payload,
  collection: S,
  where: Where,
  req: TxReq,
) {
  const docs = [];
  for (let page = 1; ; page++) {
    const rows = await p.find({ collection, where, req, depth: 0, sort: "id", limit: 100, page });
    docs.push(...rows.docs);
    if (!rows.hasNextPage) return docs;
    if (!rows.docs.length) throw new ContentError("读取不可用", 503);
  }
}
export async function accessInquiryIDs(p: Payload, customer: CustomerIdentity, req: TxReq) {
  await currentAccessCustomer(p, customer, req);
  const grants = await accessRows(
    p,
    "customer-business-grants",
    {
      and: [
        { customer: { equals: customer.id } },
        { targetKind: { equals: "inquiry" } },
        { capability: { equals: "view" } },
      ],
    },
    req,
  );
  const ids: number[] = [];
  for (const grant of grants) {
    const id = relationID(grant.inquiry);
    if (id && (await hasBusinessCapability(p, customer.id, { kind: "inquiry", id }, "view", req)))
      ids.push(id);
  }
  return ids;
}
export async function accessBusinessPage(
  p: Payload,
  customer: CustomerIdentity,
  query: PageQuery,
  caseID?: number,
  req?: TxReq,
): Promise<AccessPage<AccessCaseView | AccessQuoteView>> {
  if (!req)
    return accessTransaction(p, "read", (r) => accessBusinessPage(p, customer, query, caseID, r));
  try {
    parseAccessPage(new URLSearchParams({ page: String(query.page), limit: String(query.limit) }));
    await currentAccessCustomer(p, customer, req);
    if ((await accessTrack(p, customer.id, req)) !== "v1")
      throw new ContentError("业务不可用", 404);
    const can = (id: number, capability: "view" | "confirm-quote" = "view") =>
      hasBusinessCapability(p, customer.id, { kind: "service-case", id }, capability, req);
    const docs: (AccessCaseView | AccessQuoteView)[] = [];
    if (caseID !== undefined) {
      if (!Number.isSafeInteger(caseID) || caseID < 1) throw new ContentError("请求无效", 400);
      if (
        !(await can(caseID)) ||
        !(await p.findByID({
          collection: "service-cases",
          id: caseID,
          depth: 0,
          req,
          disableErrors: true,
        }))
      )
        throw new ContentError("业务不可用", 404);
      for (const q of await accessRows(
        p,
        "service-quotes",
        {
          and: [
            { serviceCase: { equals: caseID } },
            { status: { not_equals: "draft" } },
            { sentAt: { exists: true } },
          ],
        },
        req,
      ))
        docs.push({ ...publicQuote(q), updatedAt: q.updatedAt });
    } else {
      const grants = await accessRows(
        p,
        "customer-business-grants",
        {
          and: [
            { customer: { equals: customer.id } },
            { targetKind: { equals: "service-case" } },
            { capability: { equals: "view" } },
          ],
        },
        req,
      );
      const ids = grants.map((g) => relationID(g.serviceCase)).filter((id): id is number => !!id);
      for (const c of ids.length
        ? await accessRows(p, "service-cases", { id: { in: ids } }, req)
        : []) {
        if (!(await can(c.id))) continue;
        const inquiry = await p.findByID({
          collection: "inquiries",
          id: relationID(c.inquiry)!,
          depth: 0,
          req,
        });
        docs.push({
          id: c.id,
          inquiryReference: inquiry.reference,
          title: c.title,
          stage: c.stage,
          revision: c.revision,
          customerSummary: c.customerSummary || "",
          scheduledAt: c.resourceConfirmed ? c.scheduledAt || null : null,
          publicArrangement: c.resourceConfirmed ? c.publicArrangement || "" : "",
          latestQuote: relationID(c.latestQuote) || null,
          capabilities: { view: true, confirmQuote: await can(c.id, "confirm-quote") },
        });
      }
    }
    const offset = (query.page - 1) * query.limit;
    return {
      ...query,
      docs: docs.slice(offset, offset + query.limit),
      totalDocs: docs.length,
      hasMore: offset + query.limit < docs.length,
      asOf: new Date().toISOString(),
    };
  } catch (error) {
    if (error && typeof error === "object" && "status" in error) throw error;
    throw new ContentError("业务读取不可用", 503);
  }
}
export async function readAccessCases(p: Payload, customer: CustomerIdentity, query: PageQuery) {
  return accessBusinessPage(p, customer, query) as Promise<AccessPage<AccessCaseView>>;
}
export async function readAccessQuotes(
  p: Payload,
  customer: CustomerIdentity,
  caseID: number,
  query: PageQuery,
) {
  return accessBusinessPage(p, customer, query, caseID) as Promise<AccessPage<AccessQuoteView>>;
}
