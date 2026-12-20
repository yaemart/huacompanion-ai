import type { Team } from "../../payload-types";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { ServiceQuote } from "../../payload-types";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import {
  authenticateQuoteV3Customer,
  type QuoteV3CustomerPrincipal,
} from "../../src/server/customer/quote-v3-auth";
import { businessCustomer, businessGrant } from "./customer-business-fixture";

export type VerifyReferencesUnderTest = (
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  raw: unknown,
) => Promise<{ case: number; quote: number }>;

export type ConfirmUnderTest = (
  ...args: Parameters<VerifyReferencesUnderTest>
) => Promise<{ case: number; quote: number; duplicate?: boolean }>;

export async function quoteConfirmFixture(
  p: Payload,
  legacy = false,
  complex: boolean | "delivery" = false,
  viewOnly = false,
  expiresAt?: string,
  sharedTeam?: Team,
) {
  const x = await quoteLifecycleFixture(p, complex, expiresAt, sharedTeam);
  await quoteV3Action(p, x.f.actor, await x.send());
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const customer = await businessCustomer(p, !legacy);
  const view = !legacy
    ? await businessGrant(p, x.f.admin, customer.account.id, "service-case", x.saved.case, "view")
    : null;
  const confirm =
    !legacy && !viewOnly
      ? await businessGrant(
          p,
          x.f.admin,
          customer.account.id,
          "service-case",
          x.saved.case,
          "confirm-quote",
        )
      : null;
  if (legacy)
    await p.create({
      collection: "customer-inquiry-links",
      data: {
        customer: customer.account.id,
        inquiry: x.f.own.inquiry.id,
        active: true,
        verificationReason: "Explicit fictional legacy confirmation association",
        verifiedBy: x.f.admin.id,
        verifiedAt: new Date().toISOString(),
        dedupe: randomUUID(),
      },
    });
  const headers = new Headers({ cookie: `hua-customer=${customer.token}` });
  const principal = await authenticateQuoteV3Customer(p, headers);
  const row = () =>
    p.db.findOne<ServiceQuote>({
      collection: "service-quotes",
      where: { id: { equals: x.quote.id } },
    });
  const current = await row();
  if (!current) throw Error("Missing real sent quote fixture");
  const body = {
    action: "confirm" as const,
    quote: x.quote.id,
    key: randomUUID(),
    expectedCustomerID: customer.account.id,
    expectedQuoteUpdatedAt: current.updatedAt,
    expectedQuoteFingerprint: x.quote.contractFingerprint,
    confirmationVersion: 2 as const,
    ...(legacy ? { confirmationTrack: "legacy" as const } : {}),
  };
  return { x, customer, principal, headers, row, body, view, confirm };
}
