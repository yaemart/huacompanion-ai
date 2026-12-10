import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createLocalReq, type Payload, type PayloadRequest } from "payload";
import { businessCase } from "./customer-business-fixture";
import { privateQuoteV3Fixture } from "./quote-v3-protocol-fixture";
import { capabilityFixture } from "./capability-fixtures";
import { versionDraft, versionRecord } from "./version-storage-fixtures";
import { validateVersionDraft } from "../../src/lib/catalog-pricing";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { quoteContractFingerprintV3 } from "../../src/lib/quote-v3-contract";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { quoteV3StorageToken } from "../../src/cms/business/quote-v3-trusted";
import { reserveQuoteV3ID, insertQuoteV3Stored } from "../../src/server/business/quote-v3-storage";
import { transactionSession } from "../../src/server/db-types";

export async function quotePrivateFixture(p: Payload, teamName = "Fictional private team") {
  const team = await p.create({ collection: "teams", data: { name: teamName } });
  const admin = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional private admin",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "admin",
      active: true,
      team: team.id,
    },
  });
  const operator = await p.create({
    collection: "staff",
    user: admin,
    data: {
      name: "Fictional private operator",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "operations",
      active: true,
      team: team.id,
    },
  });
  const f = await businessCase(p, admin);
  await p.update({
    collection: "inquiries",
    user: admin,
    id: f.inquiry.id,
    data: { team: team.id, owner: operator.id },
  });
  const prototype = privateQuoteV3Fixture();
  const publicLine = prototype.quote.lines[0];
  const cap = await p.create({
    collection: "provider-capabilities",
    context: { capabilityWriteToken },
    data: {
      ...capabilityFixture(),
      revision: 1,
      team: team.id,
      staff: operator.id,
      owner: operator.id,
      checkedBy: admin.id,
      backup: null,
      productKey: publicLine.productKey,
      actionCode: publicLine.actionCode,
    },
  });
  const priceInput = { ...versionDraft("price", team.id) } as Record<string, unknown>;
  delete priceInput.kind;
  delete priceInput.scopeRevision;
  const price = await p.create({
    collection: "catalog-price-versions",
    context: { versionStorageToken },
    data: normalizeVersionRecord("price", {
      ...versionRecord("price"),
      owner: operator.id,
      version: publicLine.priceSnapshot.version,
      definition: validateVersionDraft(
        "price",
        {
          ...priceInput,
          actionCode: publicLine.actionCode,
          scopeSnapshot: publicLine.priceSnapshot.scopeSnapshot,
          validFrom: publicLine.priceSnapshot.validFrom,
          validUntil: publicLine.priceSnapshot.validUntil,
        },
        false,
      ),
    }),
  });
  prototype.teamID = team.id;
  const r = prototype.lines[0].reference;
  Object.assign(r, {
    priceID: price.id,
    priceRevision: 1,
    capabilityID: cap.id,
    subjectID: operator.id,
  });
  r.responsibilitySources.execution.id = operator.id;
  prototype.quote.serviceCase = f.c.id;
  let costVersion = 0;
  async function cost(changes: Record<string, unknown> = {}) {
    const input = { ...versionDraft("cost", team.id, operator.id, cap.id) } as Record<
      string,
      unknown
    >;
    delete input.kind;
    delete input.scenarioKey;
    const definition = validateVersionDraft(
      "cost",
      {
        ...input,
        actionCode: publicLine.actionCode,
        scopeRevision: publicLine.priceSnapshot.scopeRevision,
        ...changes,
      },
      false,
    );
    const row = await p.create({
      collection: "catalog-cost-versions",
      context: { versionStorageToken },
      data: normalizeVersionRecord("cost", {
        ...versionRecord("cost"),
        version: ++costVersion,
        owner: operator.id,
        definition,
      }),
    });
    // Independently specifies the canonical definition domain; no production digest helper.
    const digest = createHash("sha256")
      .update(JSON.stringify(["quote-cost-definition-v3", definition]))
      .digest("hex");
    return { row, definition, digest };
  }
  async function transaction<T>(fn: (req: PayloadRequest) => Promise<T>, commit = true) {
    const transactionID = await p.db.beginTransaction({ isolationLevel: "read committed" });
    assert.ok(transactionID);
    const req = await createLocalReq(
      {
        req: { transactionID },
        context: { quoteV3StorageToken, quoteV3StorageTransactionID: transactionID },
      },
      p,
    );
    try {
      const result = await fn(req);
      if (commit) {
        // Installed adapter swallows deferred COMMIT errors; surface them before commit.
        // An independent node-postgres COMMIT test covers the actual database boundary.
        await transactionSession(p, transactionID).db.execute("SET CONSTRAINTS ALL IMMEDIATE");
        await p.db.commitTransaction(transactionID);
      } else await p.db.rollbackTransaction(transactionID);
      return result;
    } catch (error) {
      await p.db.rollbackTransaction(transactionID);
      throw error;
    }
  }
  async function reserved(req: PayloadRequest) {
    const bundle = structuredClone(prototype);
    bundle.quote.id = await reserveQuoteV3ID(p, req);
    bundle.quote.contractFingerprint = quoteContractFingerprintV3(bundle.quote);
    return bundle;
  }
  async function save(req: PayloadRequest, bundle: typeof prototype) {
    return insertQuoteV3Stored(p, req, bundle.quote, {
      createdBy: admin.id,
      dedupe: randomUUID(),
    });
  }
  return { p, admin, operator, team, f, prototype, cost, transaction, reserved, save };
}
