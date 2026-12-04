import assert from "node:assert/strict";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { capabilityFixture } from "./capability-fixtures";
import { databaseFingerprints } from "./database-fingerprints";

export async function capabilityHTTP(
  p: Payload,
  base: string,
  refs: { team: number; staff: number; admin: number },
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
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const before = await databaseFingerprints(pool);
  for (const headers of [{}, ...sessions]) {
    for (const [path, method] of [
      ["?depth=2&where[qualificationBasis][contains]=Fictional", "GET"],
      ["/count", "GET"],
      ["/versions", "GET"],
      [`/${row.id}?depth=2`, "GET"],
      ["/2147483647", "GET"],
      ["", "POST"],
      [`/${row.id}`, "PATCH"],
      [`/${row.id}`, "DELETE"],
    ]) {
      const response = await fetch(base + "/api/provider-capabilities" + path, {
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
  assert.deepEqual(await databaseFingerprints(pool), before, "HTTP refusal writes nothing");
  console.log("PASS capability real HTTP closed for anonymous and all staff sessions");
}
