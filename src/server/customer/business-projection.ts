import { requiresTerms } from "../finance/terms-scope";
import type { CollectionSlug, Payload, Where } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { executeSQL } from "../db-types";
import { CrmError } from "../../lib/crm";
import { CustomerAccessError } from "../../lib/customer-access";
import type { ServiceCase } from "../../../payload-types";
import { relationID } from "../../cms/access";
import { publicQuote } from "../../lib/business";
import {
  projectBusinessQuote,
  readProjectionRows,
  readPublicQuoteLatest,
  hasQuoteV3,
} from "../business/quote-v3-projection";
import { parseAccessPage, type AccessPage, type PageQuery } from "../../lib/customer-access";
import { ContentError } from "../content/service";
import type { CustomerIdentity } from "./service";
import type { TxReq } from "./access-types";
import { currentAccessCustomer } from "./access-auth";
import { accessTrack, hasBusinessCapability } from "./access-read";
import { accessTransaction } from "./access-transaction";
export type AccessCaseView = Pick<ServiceCase, "id" | "title" | "stage" | "revision"> & {
  paymentPlan?: true;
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
export function customerBusinessError(error: unknown): ContentError {
  if (
    (error instanceof ContentError ||
      error instanceof CrmError ||
      error instanceof CustomerAccessError) &&
    [400, 401, 403, 404, 409, 413, 503].includes(error.status)
  )
    return new ContentError(error.message, error.status);
  return new ContentError("业务暂不可用", 503);
}
async function activeAccessIDs(
  p: Payload,
  customerID: number,
  kind: "inquiry" | "service-case",
  req: TxReq,
) {
  const column = kind === "inquiry" ? sql`g.inquiry_id` : sql`g.service_case_id`;
  const result = await executeSQL(
    p,
    (await req.transactionID)!,
    sql`
    SELECT ${column} AS id FROM customer_business_grants g
    WHERE g.customer_id=${customerID} AND g.target_kind=${kind} AND g.capability='view'
      AND EXISTS (SELECT 1 FROM customer_grant_sources s WHERE s.grant_id=g.id AND s.revoked_at IS NULL)
    ORDER BY ${column}`,
  );
  return result.rows.map((row) => Number(row.id));
}
export async function accessInquiryIDs(p: Payload, customer: CustomerIdentity, req: TxReq) {
  await currentAccessCustomer(p, customer, req);
  return activeAccessIDs(p, customer.id, "inquiry", req);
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
    const offset = (query.page - 1) * query.limit;
    let totalDocs = 0;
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
      const where: Where = {
        and: [
          { serviceCase: { equals: caseID } },
          { status: { not_equals: "draft" } },
          { sentAt: { exists: true } },
        ],
      };
      if (await hasQuoteV3(p, caseID, req)) {
        const views = (await readProjectionRows(p, "service-quotes", where, req))
          .sort((a, b) => a.id - b.id)
          .map((q) => ({ ...projectBusinessQuote(q, caseID), updatedAt: q.updatedAt }));
        totalDocs = views.length;
        docs.push(...views.slice(offset, offset + query.limit));
      } else {
        totalDocs = (await p.count({ collection: "service-quotes", where, req })).totalDocs;
        const page = await executeSQL(
          p,
          (await req.transactionID)!,
          sql`
          SELECT id FROM service_quotes WHERE service_case_id=${caseID} AND status!='draft' AND sent_at IS NOT NULL
          ORDER BY id LIMIT ${query.limit} OFFSET ${offset}`,
        );
        const ids = page.rows.map((row) => Number(row.id));
        for (const q of ids.length
          ? await accessRows(p, "service-quotes", { id: { in: ids } }, req)
          : [])
          docs.push({ ...publicQuote(q), updatedAt: q.updatedAt });
      }
    } else {
      const allIDs = await activeAccessIDs(p, customer.id, "service-case", req);
      totalDocs = allIDs.length;
      const ids = allIDs.slice(offset, offset + query.limit);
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
        const latest = await readPublicQuoteLatest(p, c, req);
        const paymentPlan = await requiresTerms(p, req, c.id);
        docs.push({
          id: c.id,
          inquiryReference: inquiry.reference,
          title: c.title,
          stage: c.stage,
          revision: c.revision,
          customerSummary: c.customerSummary || "",
          ...(paymentPlan && { paymentPlan: true as const }),
          scheduledAt: !paymentPlan && c.resourceConfirmed ? c.scheduledAt || null : null,
          publicArrangement: !paymentPlan && c.resourceConfirmed ? c.publicArrangement || "" : "",
          latestQuote: latest,
          capabilities: {
            view: true,
            confirmQuote: (await can(c.id, "confirm-quote")) && !paymentPlan,
          },
        });
      }
    }
    return {
      ...query,
      docs,
      totalDocs,
      hasMore: offset + query.limit < totalDocs,
      asOf: new Date().toISOString(),
    };
  } catch (error) {
    throw customerBusinessError(error);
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
export { confirmAccessQuote } from "./business-confirm";
export type { AccessConfirmInput } from "./business-confirm";
