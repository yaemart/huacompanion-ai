import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import { businessCustomer, businessCase, businessGrant } from "./customer-business-fixture";
export async function confirmFixture(p: Payload, admin: Staff) {
  const customer = await businessCustomer(p),
    f = await businessCase(p, admin);
  const view = await businessGrant(p, admin, customer.account.id, "service-case", f.c.id);
  const confirm = await businessGrant(
    p,
    admin,
    customer.account.id,
    "service-case",
    f.c.id,
    "confirm-quote",
  );
  return {
    ...f,
    customer,
    view,
    confirm,
    input: {
      action: "confirm" as const,
      quote: f.quote.id,
      key: randomUUID(),
      expectedCustomerID: customer.account.id,
      expectedQuoteUpdatedAt: f.quote.updatedAt,
    },
  };
}
