import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import { previewCustomerCutover } from "../../src/server/customer/access-preview";
import type { StaffAccessActor } from "../../src/lib/customer-access";

export async function cutoverFixture(
  p: Payload,
  admin: Staff,
  actor: StaffAccessActor,
  withCase = true,
  duplicate = false,
) {
  const customer = await p.create({
    collection: "customer-accounts",
    data: {
      email: `${randomUUID()}@example.invalid`,
      active: true,
      verifiedAt: new Date().toISOString(),
    },
  });
  const inquiry = await p.create({
    collection: "inquiries",
    req: { user: { ...admin, collection: "staff" } },
    data: {
      reference: randomUUID(),
      requestKey: randomUUID(),
      contentHash: randomUUID(),
      name: "Fictional cutover",
      email: "cutover@example.invalid",
      categories: ["business"],
      city: "Shanghai",
      status: "new",
    },
  });
  const serviceCase = withCase
    ? await p.create({
        collection: "service-cases",
        data: {
          inquiry: inquiry.id,
          title: "Fictional cutover",
          stage: "received",
          revision: 1,
        },
      })
    : null;
  const conversation = await p.create({
    collection: "support-conversations",
    data: {
      visitorHash: randomUUID(),
      startKey: randomUUID(),
      locale: "en",
      mode: "human",
      status: "open",
      aiRevision: 1,
      revision: 1,
      inquiryLinks: [{ reference: inquiry.reference }, { reference: "fictional-unrelated" }],
    },
  });
  const links = [];
  for (let i = 0; i < (duplicate ? 2 : 1); i++)
    links.push(
      await p.create({
        collection: "customer-inquiry-links",
        data: {
          customer: customer.id,
          inquiry: inquiry.id,
          conversation: conversation.id,
          verifiedBy: admin.id,
          verificationReason: "Fictional identity verification is not confirmation evidence",
          verifiedAt: new Date().toISOString(),
          active: true,
          dedupe: randomUUID(),
        },
      }),
    );
  await p.create({
    collection: "customer-sessions",
    data: {
      customer: customer.id,
      tokenHash: randomUUID(),
      expiresAt: new Date(Date.now() + 86400000).toISOString(),
    },
  });
  if (serviceCase)
    await p.create({
      collection: "service-quotes",
      data: {
        serviceCase: serviceCase.id,
        dedupe: randomUUID(),
        revision: 1,
        status: "accepted",
        title: "Fictional historical quote",
        scope: "Fictional scope",
        included: "Fictional included",
        excluded: "Fictional excluded",
        terms: "Fictional terms",
        currency: "CNY",
        lines: [],
        totalMinor: 10000,
        expiresAt: new Date(Date.now() + 86400000).toISOString(),
        sentAt: new Date().toISOString(),
        confirmedAt: new Date().toISOString(),
        confirmedBy: customer.id,
        createdBy: admin.id,
      },
    });
  const preview = await previewCustomerCutover(p, actor, customer.id);
  return {
    customer,
    inquiry,
    serviceCase,
    conversation,
    links,
    preview,
    command: {
      action: "apply-cutover" as const,
      operationKey: randomUUID(),
      expectedActorID: admin.id,
      customerID: customer.id,
      baselineDigest: preview.baselineDigest,
      reason: "Fictional explicit cutover approval",
      confirmations: [] as { caseID: number; evidence: string }[],
    },
  };
}
