import { createHash, randomUUID } from "node:crypto";
import type { PayloadRequest } from "payload";
import type { quotePrivateFixture } from "./quote-private-fixture";
import {
  quoteV3PrivateDigest,
  requiredQuoteV3ReviewSets,
  validateQuoteV3PrivateBundle,
} from "../../src/lib/quote-v3-protocol";
import {
  insertQuoteV3Stored,
  insertQuoteV3CatalogLinks,
} from "../../src/server/business/quote-v3-storage";
import { insertQuoteV3Costs } from "../../src/server/business/quote-v3-cost-storage";

export async function quoteEvidenceFixture(f: Awaited<ReturnType<typeof quotePrivateFixture>>) {
  const { p } = f;
  const manager = await p.create({
    collection: "staff",
    user: f.admin,
    data: {
      name: "Fictional evidence manager",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "operations",
      additionalRoles: ["manager"],
      active: true,
      team: f.team.id,
    },
  });
  async function quote(
    req: PayloadRequest,
    author = f.admin.id,
    multi = false,
    known: Awaited<ReturnType<typeof f.cost>> | null = null,
  ) {
    const b = await f.reserved(req);
    if (multi) {
      const lineId = randomUUID();
      b.quote.lines.push({ ...structuredClone(b.quote.lines[0]), lineId });
      b.lines.push({ ...structuredClone(b.lines[0]), lineId });
      b.lines.reverse();
      b.quote.totalMinor = 40000;
      const { quoteContractFingerprintV3 } = await import("../../src/lib/quote-v3-contract");
      b.quote.contractFingerprint = quoteContractFingerprintV3(b.quote);
    }
    if (known)
      for (const line of b.lines)
        Object.assign(line.cost, {
          completeness: "complete",
          costVersion: known.row.id,
          definitionDigest: known.digest,
          scenarioKey: known.definition.scenarioKey,
          unitCostMinor: 835,
          lineCostMinor: 1670,
          missing: [],
        });
    await insertQuoteV3Stored(p, req, b.quote, { createdBy: author, dedupe: randomUUID() });
    await insertQuoteV3CatalogLinks(p, req, b);
    await insertQuoteV3Costs(p, req, b);
    return b;
  }
  async function event(
    b: Awaited<ReturnType<typeof quote>> | null,
    req?: PayloadRequest,
    actor = manager.id,
    action = "review",
    code = "approved",
    customer: number | null = null,
  ) {
    const operationKey = randomUUID();
    const row = await p.create({
      collection: "service-events",
      req,
      data: {
        serviceCase: f.f.c.id,
        dedupe: `quote-v3:${customer ? "customer" : "staff"}:${customer ?? actor}:${operationKey}`,
        action,
        actor: customer ? null : actor,
        customer,
        reason: null,
        detail: {
          protocol: "quote-v3",
          quote: b?.quote.id ?? null,
          quoteRevision: b?.quote.revision ?? null,
          contractFingerprint: b?.quote.contractFingerprint ?? null,
          code,
        },
      },
    });
    return { row, operationKey };
  }
  function proof(
    b: Awaited<ReturnType<typeof quote>>,
    reviewEvent: number,
    reviewer = manager.id,
    decision = "approved",
    selfReview = false,
  ) {
    const normalized = validateQuoteV3PrivateBundle(b);
    const required = requiredQuoteV3ReviewSets(b);
    return {
      quote: b.quote.id,
      reviewEvent,
      reviewer,
      record: {
        decision,
        selfReview,
        reason: "PRIVATE fictional manager review reason",
        publicFingerprint: b.quote.contractFingerprint,
        privateIntentDigest: quoteV3PrivateDigest(b),
        costDigest: createHash("sha256")
          .update(
            JSON.stringify([
              "quote-cost-snapshots-v3",
              normalized.lines.map((l) => [l.lineId, l.cost]),
            ]),
          )
          .digest("hex"),
        required,
        confirmed:
          decision === "approved"
            ? structuredClone(required)
            : {
                responsibility: [],
                priceAdjustment: [],
                collection: [],
                unknownCost: [],
              },
        signature: "f".repeat(64),
      },
    };
  }
  function receipt(
    b: Awaited<ReturnType<typeof quote>> | null,
    e: Awaited<ReturnType<typeof event>>,
    staff: number | null = manager.id,
    customer: number | null = null,
    action = "review",
  ) {
    return {
      serviceCase: f.f.c.id,
      quote: b?.quote.id ?? null,
      staff,
      customer,
      operationKey: e.operationKey,
      record: {
        protocolDomain: "quote-v3",
        principalKind: customer ? "customer" : "staff",
        principalID: customer ?? staff,
        action,
        inputDigest: "a".repeat(64),
        epoch: "b".repeat(64),
        resultDigest: "c".repeat(64),
        result: {
          case: f.f.c.id,
          quote: b?.quote.id ?? null,
          quoteRevision: b?.quote.revision ?? null,
          eventID: e.row.id,
          ...(action === "confirm" ? { fingerprint: b?.quote.contractFingerprint } : {}),
        },
      },
    };
  }
  return { manager, quote, event, proof, receipt };
}
