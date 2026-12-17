import { createHmac, randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteCommandFixture } from "./quote-command-fixture";
import { approveSingleUnknownLifecycle } from "./quote-lifecycle-fixture";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { authenticateQuoteV3Customer } from "../../src/server/customer/quote-v3-auth";
import { confirmQuoteV3 } from "../../src/server/customer/quote-v3-confirm";
import { itemizeConfirmedQuote } from "../../src/server/delivery/itemize";
import { businessCustomer, businessGrant } from "./customer-business-fixture";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { assemblyProvider } from "./quote-assembly-fixture";

export const at = (ms: number) => new Date(ms).toISOString();
export async function resourceFixture(
  p: Payload,
  db: pg.Client,
  backup: boolean | "supplier" | "execution" | "historical" | "amendment" | "acceptance" = true,
  templated = false,
  beforeItemization?: (f: Awaited<ReturnType<typeof quoteCommandFixture>>) => Promise<void>,
) {
  const f = await quoteCommandFixture(p);
  if (
    backup === true ||
    backup === "execution" ||
    backup === "amendment" ||
    backup === "acceptance"
  )
    await p.update({
      collection: "provider-capabilities",
      id: f.capability.id,
      context: { capabilityWriteToken },
      data: { revision: 2, backup: f.alternative.id },
    });
  const body = structuredClone(f.intent);
  const supplier =
    backup === "supplier" || backup === "acceptance" ? await assemblyProvider(f) : null;
  if (supplier) {
    const capability = await f.createCapability(f.operator, {
      subjectType: "provider",
      staff: null,
      provider: supplier.id,
      backup: f.alternative.id,
    });
    const line = body.quote.lines[0];
    line.capabilityID = capability.id;
    line.fulfillment = "supplier";
    line.responsibility.execution = {
      ...line.responsibility.execution,
      kind: "provider",
      id: supplier.id,
    };
  }
  const windowStart = Date.now() + 15000;
  body.quote.lines[0].serviceWindow.startsAt = at(windowStart);
  if (backup === "amendment" || backup === "acceptance") {
    const first = body.quote.lines[0];
    first.unit = "per-hour";
    first.quantity = 10;
    first.priceID = (await f.createPrice({ unit: "per-hour" })).id;
    await p.update({
      collection: "provider-capabilities",
      id: f.alternative.id,
      context: { capabilityWriteToken },
      data: { revision: 2, backup: f.capability.id },
    });
  }
  if (backup === "acceptance") {
    const material = structuredClone(f.intent.quote.lines[0]);
    material.label = "材料核对";
    material.clientLineKey = randomUUID();
    material.serviceWindow.startsAt = at(windowStart);
    const car = structuredClone(material);
    car.clientLineKey = randomUUID();
    car.label = "车辆安排";
    car.capabilityID = (await f.createCapability(f.admin, { backup: f.capability.id })).id;
    car.responsibility.execution.id = f.admin.id;
    body.quote.lines.push(material, car);
  }
  if (backup === "execution") {
    const first = body.quote.lines[0];
    first.label = "材料";
    const hourly = structuredClone(first);
    hourly.clientLineKey = randomUUID();
    hourly.unit = "per-hour";
    hourly.priceID = (await f.createPrice({ unit: "per-hour" })).id;
    hourly.label = "翻译";
    hourly.capabilityID = f.alternative.id;
    hourly.responsibility.execution.id = f.other.id;
    await p.update({
      collection: "provider-capabilities",
      id: f.alternative.id,
      context: { capabilityWriteToken },
      data: { revision: 2, backup: f.capability.id },
    });
    const car = structuredClone(first);
    car.clientLineKey = randomUUID();
    car.label = "车辆";
    car.capabilityID = (await f.createCapability(f.admin, { backup: f.capability.id })).id;
    car.responsibility.execution.id = f.admin.id;
    body.quote.lines.push(hourly, car);
  }
  if (templated) {
    const { included, excluded, terms } = body.quote;
    const settings = await p.updateGlobal({
      slug: "quote-template-settings",
      user: f.admin,
      data: { templates: [{ category: "arrival", enabled: true, included, excluded, terms }] },
    });
    body.quote.termsSource = {
      kind: "template",
      templateKey: "arrival",
      sourceUpdatedAt: settings.updatedAt!,
    };
  }
  const x = await approveSingleUnknownLifecycle(p, f, body);
  await quoteV3Action(p, f.actor, await x.send());
  await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
  const customer = await businessCustomer(p, true);
  const caseID = x.saved.case;
  for (const grant of ["view", "confirm-quote"] as const)
    await businessGrant(p, f.admin, customer.account.id, "service-case", caseID, grant);
  const principal = await authenticateQuoteV3Customer(
    p,
    new Headers({ cookie: "hua-customer=" + customer.token }),
  );
  const confirmation = {
    action: "confirm",
    quote: x.quote.id,
    key: randomUUID(),
    expectedCustomerID: customer.account.id,
    expectedQuoteUpdatedAt: (await x.row())!.updatedAt,
    expectedQuoteFingerprint: x.quote.contractFingerprint,
    confirmationVersion: 2,
  };
  await confirmQuoteV3(p, principal, confirmation);
  // A legacy whole-case flag alone must never let a delivery item start.
  const c = await p.update({
    collection: "service-cases",
    id: caseID,
    depth: 0,
    data: {
      resourceConfirmed: true,
      ...(backup === "historical" ? { stage: "completed" as const, completedAt: f.at(-1) } : {}),
    },
  });
  const source = {
    caseID,
    quoteID: x.quote.id,
    quoteRevision: x.quote.revision,
    contractFingerprint: x.quote.contractFingerprint,
    expectedCaseRevision: c.revision,
  };
  await beforeItemization?.(f);
  const itemization = {
    ...source,
    protocol: "delivery-itemize-v1",
    expectedActorID: f.operator.id,
    operationKey: randomUUID(),
  };
  const { batchID } = await itemizeConfirmedQuote(p, f.actor, itemization);
  const itemID = Number(
    (await db.query("SELECT id FROM delivery_items WHERE batch_id=$1 ORDER BY id", [batchID]))
      .rows[0].id,
  );
  const lineId = x.quote.lines[0].lineId;
  const command = (revision = 1, actor = f.manager) => ({
    ...source,
    itemID,
    lineId,
    expectedItemRevision: revision,
    expectedActorID: actor.id,
    operationKey: randomUUID(),
    protocol: "delivery-resources-v1" as const,
  });
  const capacity = (ids: number[] = []) => ({
    protocol: "delivery-capacity-v1",
    teamID: f.team.id,
    expectedActorID: f.manager.id,
    operationKey: randomUUID(),
    subjectType: supplier ? "provider" : "staff",
    subjectID: supplier?.id ?? f.operator.id,
    capacity: 1,
    startsAt: f.at(-1),
    endsAt: f.at(26),
    evidence: "Fixture roster",
    poolName: "Operator",
    requiredFor: ids,
  });
  const reserve = (start: number, end: number, rev = 1) => ({
    ...command(rev),
    startsAt: at(start),
    endsAt: at(end),
    expiresAt: at(start),
    location: "Shanghai service desk",
    customerConditions: "Bring the original appointment slip",
  });
  const confirm = (rev: number) => ({
    ...command(rev),
    source: "verified-roster",
    reference: "Private roster approval",
    validUntil: f.at(26),
    executor: f.operator.name,
  });
  return {
    body,
    itemization,
    confirmation,
    customer,
    principal,
    lines: x.quote.lines,
    windowStart,
    f,
    source,
    command,
    reserve,
    confirm,
    capacity,
    itemID,
    lineId,
    manager: f.actors.get(f.manager.id)!,
    admin: f.actors.get(f.admin.id)!,
  };
}

export async function releaseFixture(
  p: Payload,
  db: pg.Client,
  x: Awaited<ReturnType<typeof resourceFixture>>,
  state: string,
  until: string,
  change: Record<string, unknown> = {},
) {
  const proof = {
    caseID: x.source.caseID,
    itemID: x.itemID,
    quoteID: x.source.quoteID,
    quoteRevision: x.source.quoteRevision,
    lineId: x.lineId,
    contractFingerprint: x.source.contractFingerprint,
    state,
    validUntil: until,
    ...change,
  };
  const mac = createHmac("sha256", p.secret)
    .update(JSON.stringify(["delivery-fixture-v1", process.env.HUA_DELIVERY_STORAGE_RUN_ID, proof]))
    .digest("hex");
  await db.query(
    "INSERT INTO fixture_delivery_clearance(item_id,body,signature) VALUES ($1,$2,$3)",
    [x.itemID, JSON.stringify(proof), mac],
  );
}
