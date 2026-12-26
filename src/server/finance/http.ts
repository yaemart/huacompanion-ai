import { outflowWork } from "./outflow-work";
import { customerOverview, customerRefundCommand } from "./customer-overview";
import { readDesk, previewCorrection } from "./desk";
import { isFinance, isOperator } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { parseDay } from "../../lib/finance/protocol";
import { quoteV3UUID } from "../../lib/quote-v3-contract";
import { quoteV3StaffBodyLimit } from "../../lib/quote-v3-protocol";
import { quoteRecoveryID } from "../business/quote-v3-http";
import { checkOrigin, limitedJSON } from "../content/auth";
import { ContentError } from "../content/error";
import { authenticateNativeStaff } from "../crm/access";
import { authenticateQuoteV3Customer } from "../customer/quote-v3-auth";
import { deliveryEnvironmentMatches } from "../delivery/transaction";
import { supportPayload } from "../support/auth";
import { financeRunID } from "../../../scripts/lib/finance-target.mjs";
import {
  customerFundsCommand,
  financeCommand,
  readFinanceReceipt,
  type FinancePrincipal,
} from "./commands";
import { readCustomerFunds, readFinance, type FinanceQuery } from "./read";
import { financeStorage } from "./storage";
import { FinanceCommitUnknown } from "./transaction";

const headers = { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" };
const digestHeader = "X-Finance-Intent-Digest";
const evidenceHeader = "X-Finance-Evidence-Payment";
const error = "资金请求未完成";
const invalid = (): never => {
  throw new CrmError(error, 400);
};

export function rejectedMethod(receipt: boolean) {
  return Response.json(
    { error },
    { status: 405, headers: { ...headers, Allow: receipt ? "GET" : "GET, POST" } },
  );
}
function fields(url: string, allowed: string[]) {
  const params = new URL(url).searchParams;
  for (const name of params.keys())
    if (!allowed.includes(name) || params.getAll(name).length !== 1) invalid();
  return params;
}
const scopeFields = [
  "channel",
  "merchantAccountID",
  "payee",
  "providerID",
  "currency",
  "businessDate",
];
function staffQuery(request: Request): FinanceQuery {
  const evidence = request.headers.get(evidenceHeader);
  const params = fields(
    request.url,
    evidence === null ? ["caseID", "offset", "limit", "lineId", ...scopeFields] : ["caseID"],
  );
  const query: FinanceQuery = { caseID: quoteRecoveryID(params.get("caseID")) };
  if (evidence !== null) {
    // Audited reads require an explicit same-origin request. No evidence identifiers in URLs.
    if (request.headers.get("sec-fetch-site") !== "same-origin") checkOrigin(request);
    query.evidencePaymentID = quoteRecoveryID(evidence);
  }
  if (params.has("offset"))
    query.offset = params.get("offset") === "0" ? 0 : quoteRecoveryID(params.get("offset"));
  if (params.has("limit")) query.limit = quoteRecoveryID(params.get("limit"));
  try {
    if (params.has("lineId")) query.lineId = quoteV3UUID(params.get("lineId"));
    if (scopeFields.some((k) => params.has(k))) {
      const kind = params.get("payee");
      const payee = params.has("providerID")
        ? { kind, id: quoteRecoveryID(params.get("providerID")) }
        : { kind };
      query.day = parseDay({
        channel: params.get("channel"),
        merchantAccountID: quoteRecoveryID(params.get("merchantAccountID")),
        payee,
        currency: params.get("currency"),
        businessDate: params.get("businessDate"),
      });
    }
  } catch {
    return invalid();
  }
  return query;
}
async function intent(request: Request) {
  if (
    new URL(request.url).search ||
    request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "application/json"
  )
    return invalid();
  const body = await limitedJSON(request, quoteV3StaffBodyLimit);
  // Match the quote transport limit without changing historical command digests.
  for (const list of [body?.entries, body?.terms?.lines, body?.hold?.entries])
    if (Array.isArray(list) && list.length > 30) return invalid();
  return body;
}
export async function financeHTTP(
  request: Request,
  domain: FinancePrincipal["kind"],
  receipt = false,
  desk = false,
) {
  try {
    const write = request.method === "POST";
    if (request.method !== "GET" && (!write || receipt)) return rejectedMethod(receipt);
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin" && site !== "none") throw new CrmError(error, 403);
    if (write || request.headers.has("origin")) checkOrigin(request);
    if (!receipt && request.headers.has(digestHeader)) return invalid();
    if (request.headers.has(evidenceHeader) && (write || receipt || domain === "customer"))
      return invalid();
    if (!deliveryEnvironmentMatches()) throw new CrmError(error, 503);
    financeRunID();
    const p = await supportPayload();
    // Check the actual database before either session lookup. Each domain operation
    // also rechecks this binding and its grants inside the ledger transaction.
    await financeStorage(p, true, async () => undefined);
    const actor: FinancePrincipal =
      domain === "staff"
        ? { kind: "staff", user: await authenticateNativeStaff(p, request.headers) }
        : { kind: "customer", customer: await authenticateQuoteV3Customer(p, request.headers) };
    if (actor.kind === "staff" && !isOperator(actor.user) && !isFinance(actor.user))
      throw new CrmError(error, 403);
    const bound = request.headers.get("X-Finance-Actor");
    if (bound !== null && (actor.kind !== "staff" || String(actor.user.id) !== bound))
      throw new CrmError(error, 403);
    if (desk && actor.kind === "customer") {
      if (write) return rejectedMethod(true);
      const params = fields(request.url, ["caseID", "expectedCustomerID"]);
      const view = await customerOverview(
        p,
        actor.customer,
        quoteRecoveryID(params.get("caseID")),
        quoteRecoveryID(params.get("expectedCustomerID")),
      );
      return Response.json(view, { headers });
    }
    if (desk) {
      if (actor.kind !== "staff") throw new CrmError(error, 403);
      if (!write && new URL(request.url).searchParams.has("view")) {
        const params = fields(request.url, ["caseID", "view"]);
        if (params.get("view") !== "outflows" || request.headers.has(evidenceHeader))
          return invalid();
        return Response.json(
          await outflowWork(p, actor.user, quoteRecoveryID(params.get("caseID"))),
          { headers },
        );
      }
      const input = write ? await intent(request) : null;
      if (input?.protocol === "finance-work-v1" && !request.headers.has(evidenceHeader)) {
        return Response.json(await outflowWork(p, actor.user, input.caseID, input, false), {
          headers,
        });
      }
      if (!isFinance(actor.user)) throw new CrmError(error, 403);
      if (request.headers.has(evidenceHeader)) return invalid();
      const result = write
        ? await previewCorrection(p, actor.user, input)
        : await readDesk(
            p,
            actor.user,
            quoteRecoveryID(fields(request.url, ["caseID"]).get("caseID")),
          );
      return Response.json(result, { headers });
    }
    if (receipt) {
      const params = fields(request.url, ["operationKey", "view"]);
      const key = params.get("operationKey") ?? invalid();
      if (params.has("view") && params.get("view") !== "attempt") return invalid();
      const digest = request.headers.get(digestHeader) ?? undefined;
      const result = await readFinanceReceipt(p, actor, key, {
        digest,
        attempt: params.has("view"),
      });
      return Response.json(result, { headers });
    }
    if (write) {
      const body = await intent(request);
      const result =
        actor.kind === "staff"
          ? await financeCommand(
              p,
              actor.user,
              body?.protocol === "finance-work-v1"
                ? await outflowWork(p, actor.user, body.caseID, body, true)
                : body,
            )
          : await customerFundsCommand(
              p,
              actor.customer,
              body?.protocol === "customer-refund-v1"
                ? await customerRefundCommand(p, actor.customer, body)
                : body,
            );
      return Response.json(result, { headers });
    }
    const result =
      actor.kind === "staff"
        ? await readFinance(p, actor.user, staffQuery(request), "not-found")
        : await readCustomerFunds(
            p,
            actor.customer,
            quoteRecoveryID(fields(request.url, ["caseID"]).get("caseID")),
          );
    return Response.json(result, { headers });
  } catch (e) {
    const status = e instanceof CrmError || e instanceof ContentError ? e.status : 503;
    const unknown = request.method === "POST" && e instanceof FinanceCommitUnknown;
    return Response.json(unknown ? { error, outcome: e.outcome } : { error }, { status, headers });
  }
}
