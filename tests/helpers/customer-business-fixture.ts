import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { customerHash } from "../../src/lib/customer";
export async function businessCustomer(p: Payload, native = true) {
  const account = await p.create({
    collection: "customer-accounts",
    data: {
      email: `${randomUUID()}@example.invalid`,
      active: true,
      verifiedAt: new Date().toISOString(),
    },
  });
  const token = randomUUID().replaceAll("-", "").repeat(2);
  const session = await p.create({
    collection: "customer-sessions",
    data: {
      customer: account.id,
      tokenHash: customerHash(token),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    },
  });
  if (native)
    await p.create({
      collection: "customer-access-cutovers",
      context: { customerAccessWriteToken },
      data: {
        customer: account.id,
        kind: "native",
        baselineDigest: "0".repeat(64),
        revision: 1,
        appliedAt: new Date().toISOString(),
        coverage: [],
        reviewCases: [],
      },
    });
  return {
    account,
    session,
    token,
    identity: { id: account.id, email: account.email, customerSessionID: session.id },
  };
}
export async function businessCase(p: Payload, admin: Staff, n = 1) {
  const inquiry = await p.create({
    collection: "inquiries",
    req: { user: { ...admin, collection: "staff" } },
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Private inquiry name",
      email: "fictional@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
    },
  });
  const c = await p.create({
    collection: "service-cases",
    data: {
      inquiry: inquiry.id,
      title: "Public case",
      stage: "awaiting-confirmation",
      revision: 1,
      customerSummary: "Public summary",
      scheduledAt: new Date().toISOString(),
      publicArrangement: "Hidden until approved",
      resourceConfirmed: false,
      internalArrangement: "SECRET ARRANGEMENT",
    },
  });
  const quotes = [];
  for (let i = 0; i < n; i++)
    quotes.push(
      await p.create({
        collection: "service-quotes",
        data: {
          serviceCase: c.id,
          dedupe: randomUUID(),
          revision: i + 1,
          status: "sent",
          title: `Public quote ${i}`,
          scope: "Public scope",
          included: "Public included",
          excluded: "Public excluded",
          terms: "Public terms",
          currency: "CNY",
          lines: [{ label: "Public help", quantity: 1, unitMinor: 10000 }],
          totalMinor: 10000,
          internalCostMinor: 1234,
          expiresAt: new Date(Date.now() + 86400000).toISOString(),
          sentAt: new Date().toISOString(),
          createdBy: admin.id,
        },
      }),
    );
  const quote = quotes.at(-1)!;
  await p.update({ collection: "service-cases", id: c.id, data: { latestQuote: quote.id } });
  return { inquiry, c, quote, quotes };
}
export async function businessGrant(
  p: Payload,
  admin: Staff,
  customer: number,
  kind: "inquiry" | "service-case",
  id: number,
  capability: "view" | "confirm-quote" = "view",
) {
  const grant = await p.create({
    collection: "customer-business-grants",
    context: { customerAccessWriteToken },
    data: {
      customer,
      targetKind: kind,
      ...(kind === "inquiry" ? { inquiry: id } : { serviceCase: id }),
      capability,
      revision: 1,
    },
  });
  const source = await p.create({
    collection: "customer-grant-sources",
    context: { customerAccessWriteToken },
    data: {
      grant: grant.id,
      kind: "independent",
      evidence: "Fictional explicit authorization evidence",
      reason: "Fictional permission test",
      createdBy: admin.id,
      grantedAt: new Date().toISOString(),
    },
  });
  return { grant, source };
}
