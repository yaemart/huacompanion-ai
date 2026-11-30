import assert from "node:assert/strict";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { legacyCoverageComplete } from "../../src/server/customer/access-coverage";
import { accessTrack } from "../../src/server/customer/access-read";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { relationID } from "../../src/cms/access";
import { databaseFingerprints } from "./database-fingerprints";

export async function testCutoverCoverageReview(
  p: Payload,
  linkID: number,
  markerID: number,
  foreignMarkerID: number,
  foreignSourceID: number,
  adminID: number,
): Promise<void> {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const complete = () =>
    accessTransaction(p, "read", (req) => legacyCoverageComplete(p, linkID, req));
  const marker = await p.findByID({
    collection: "customer-access-cutovers",
    id: markerID,
    depth: 0,
  });
  const failures: unknown[] = [];
  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log(`PASS B2a review: ${name}`);
    } catch (error) {
      failures.push(error);
      console.log(`FAIL B2a review: ${name}: ${String(error)}`);
    }
  };
  await check(
    "malformed marker cannot be valid coverage while accessTrack rejects it",
    async () => {
      try {
        for (const invalid of [[0], [1, 1], ["fictional-invalid-case"]]) {
          await pool.query(
            "UPDATE customer_access_cutovers SET review_cases=$1::jsonb WHERE id=$2",
            [JSON.stringify(invalid), markerID],
          );
          const before = await databaseFingerprints(pool);
          await assert.rejects(
            () =>
              accessTransaction(p, "read", (req) =>
                accessTrack(p, Number(relationID(marker.customer)), req),
              ),
            { status: 503 },
          );
          assert.equal(await complete(), false);
          assert.deepEqual(await databaseFingerprints(pool), before);
        }
      } finally {
        await pool.query("UPDATE customer_access_cutovers SET review_cases=$1::jsonb WHERE id=$2", [
          JSON.stringify(marker.reviewCases),
          markerID,
        ]);
      }
      assert.equal(await complete(), true);
    },
  );
  await check(
    "extra legacy source attached to foreign cutover must block complete coverage",
    async () => {
      const source = await p.findByID({
        collection: "customer-grant-sources",
        id: foreignSourceID,
        depth: 0,
      });
      await p.create({
        collection: "customer-grant-sources",
        context: { customerAccessWriteToken },
        data: {
          grant: Number(relationID(source.grant)),
          kind: "legacy-import",
          legacyLink: linkID,
          cutover: foreignMarkerID,
          evidence: "Fictional contradictory source evidence",
          reason: "Fictional cross-cutover ownership fault",
          createdBy: adminID,
          grantedAt: new Date().toISOString(),
        },
      });
      const before = await databaseFingerprints(pool);
      assert.equal(await complete(), false);
      assert.deepEqual(await databaseFingerprints(pool), before);
    },
  );
  assert.equal(failures.length, 0, failures.map(String).join("\n"));
}
