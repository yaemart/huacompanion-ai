import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { versionDraft, versionRecord } from "./version-storage-fixtures";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { capabilityFixture } from "./capability-fixtures";
import { databaseFingerprints } from "./database-fingerprints";
import { catalogVersionCommand } from "../../src/server/catalog/pricing";
import { versionIntent } from "./version-command-fixtures";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";

export async function capabilityHTTP(
  p: Payload,
  base: string,
  refs: { team: number; staff: number; admin: number; manager: number },
  sessions: Record<string, string>[],
) {
  const secret = "Fictional hidden qualification evidence";
  const data = {
    ...capabilityFixture(),
    team: refs.team,
    staff: refs.staff,
    owner: refs.staff,
    checkedBy: refs.admin,
    qualificationBasis: secret,
    backup: null,
    revision: 1,
  };
  const row = await p.create({
    collection: "provider-capabilities",
    data,
    context: { capabilityWriteToken },
  });
  const operationKey = randomUUID();
  await providerCapabilityCommand(
    p,
    { id: refs.admin, collection: "staff" },
    {
      action: "create",
      operationKey,
      expectedActorID: refs.admin,
      teamID: refs.team,
      expectedRevision: 0,
      reason: "Fictional HTTP closure fixture",
      draft: Object.fromEntries(
        Object.entries(data).filter(
          ([key]) =>
            !["team", "checkedBy", "checkedAt", "reviewState", "accepting", "revision"].includes(
              key,
            ),
        ),
      ),
    },
  );
  const receipt = (
    await p.find({
      collection: "capability-operations",
      depth: 0,
      limit: 1,
      where: { key: { equals: `${refs.admin}:${operationKey}` } },
    })
  ).docs[0];
  assert.ok(receipt);
  const versions: (readonly ["catalog-price-versions" | "catalog-cost-versions", number])[] = [];
  for (const kind of ["price", "cost"] as const) {
    const collection = `catalog-${kind}-versions` as const;
    const saved = await p.create({
      collection,
      context: { versionStorageToken },
      depth: 0,
      data: normalizeVersionRecord(kind, {
        ...versionRecord(kind),
        owner: refs.staff,
        definition: {
          ...versionDraft(kind, refs.team, refs.staff, row.id),
          productKey: data.productKey,
          actionCode: data.actionCode,
        },
      }),
    });
    versions.push([collection, saved.id] as const);
  }
  const body = versionIntent("price", refs.team, refs.manager);
  body.command.operationKey = randomUUID();
  const catalogReceipt = await catalogVersionCommand(
    p,
    { id: refs.manager, collection: "staff" },
    body,
  );
  const event = (
    await p.find({
      collection: "catalog-version-events",
      depth: 0,
      limit: 1,
      where: { key: { equals: `${refs.manager}:${catalogReceipt.operationKey}` } },
    })
  ).docs[0];
  assert.ok(event);
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const before = await databaseFingerprints(pool);
  for (const headers of [{}, ...sessions]) {
    for (const [collection, id] of [
      ["provider-capabilities", row.id],
      ["capability-operations", receipt.id],
      ...versions,
      ["catalog-version-events", event.id],
    ] as const) {
      for (const [path, method] of [
        ["?depth=2&where[qualificationBasis][contains]=Fictional", "GET"],
        ["/count", "GET"],
        ["/versions", "GET"],
        [`/${id}?depth=2`, "GET"],
        ["/2147483647", "GET"],
        ["", "POST"],
        [`/${id}`, "PATCH"],
        [`/${id}`, "DELETE"],
      ]) {
        const response = await fetch(base + "/api/" + collection + path, {
          method,
          headers: { ...headers, origin: base, "Content-Type": "application/json" },
          ...(method === "GET"
            ? {}
            : { body: JSON.stringify({ ...data, capabilityWriteToken: "fake" }) }),
        });
        assert.equal(response.status, 501, `${method} ${path} remains disabled`);
        assert.equal((await response.text()).includes(secret), false);
      }
    }
  }
  assert.deepEqual(await databaseFingerprints(pool), before, "HTTP refusal writes nothing");
  console.log(
    "PASS capability/receipt, separate price/cost and catalog event real HTTP501: 240 requests, anonymous and all staff roles",
  );
}
