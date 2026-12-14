import type { Payload, PayloadRequest } from "payload";
import {
  customerCookie,
  quoteConfirmationSession,
  customerHash,
  validCustomerToken,
  usableCustomerSession,
} from "../../lib/customer";
import { quoteConfirmationSessionHeader } from "../../lib/quote-v3-types";
import { relationID } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { customerSession } from "./service";
import { currentAccessCustomer } from "./access-auth";
import { quoteSnapshotReleased } from "../business/quote-v3-release";
import { quoteV3Session } from "../business/quote-v3-transaction";
export type QuoteV3CustomerPrincipal = Readonly<{ kind: "customer" }>;
const sources = new WeakMap<
  QuoteV3CustomerPrincipal,
  { p: Payload; token: string; id: number; session: number }
>();
const invalid = (): never => {
  throw new CrmError("客户会话无效", 401);
};
export async function authenticateQuoteV3Customer(p: Payload, headers: Headers) {
  const copy = new Headers(headers);
  if (!(await quoteSnapshotReleased(p))) throw new CrmError("报价尚未开放", 503);
  const customer = await customerSession(p, copy);
  const binding = copy.get(quoteConfirmationSessionHeader);
  if (binding !== null && binding !== quoteConfirmationSession(p.secret, customer))
    return invalid();
  const token = copy
    .get("cookie")
    ?.split(";")
    .map((s) => s.trim())
    .find((s) => s.startsWith(customerCookie + "="))
    ?.slice(customerCookie.length + 1);
  if (!validCustomerToken(token)) return invalid();
  const principal = Object.freeze({ kind: "customer" } as const);
  sources.set(principal, { p, token, id: customer.id, session: customer.customerSessionID });
  return principal;
}
export async function currentQuoteV3Customer(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  req: PayloadRequest,
) {
  const source = sources.get(principal);
  if (!source || source.p !== p) return invalid();
  await quoteV3Session(p, req);
  const sessions = (
    await p.find({
      collection: "customer-sessions",
      where: { tokenHash: { equals: customerHash(source.token) } },
      limit: 2,
      depth: 0,
      req,
    })
  ).docs;
  const session = sessions[0];
  if (
    sessions.length !== 1 ||
    !usableCustomerSession(session) ||
    session.id !== source.session ||
    relationID(session.customer) !== source.id
  )
    return invalid();
  return currentAccessCustomer(p, { id: source.id, customerSessionID: source.session }, req);
}
