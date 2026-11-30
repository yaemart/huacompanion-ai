import assert from "node:assert/strict";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { CustomerIdentity } from "../../src/server/customer/service";
import {
  readAccessInquiries,
  readAccessMessages,
} from "../../src/server/customer/access-projection";
import { databaseFingerprints } from "./database-fingerprints";
export async function projectionBoundaries(
  p: Payload,
  customer: CustomerIdentity,
  inquiryID: number,
  conversationID: number,
  reference: string,
) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const query = { page: 1, limit: 25 };
  const before = await databaseFingerprints(pool);
  for (const blank of ["", " ", "\t\r\n", "\u00a0", "\u2000", "\ufeff"]) {
    await pool.query("UPDATE inquiries SET reference=$2 WHERE id=$1", [inquiryID, blank]);
    await pool.query("UPDATE support_conversations SET inquiry_links=$2::jsonb WHERE id=$1", [
      conversationID,
      JSON.stringify([{ reference: blank }]),
    ]);
    try {
      assert.equal(
        (await readAccessInquiries(p, customer, query)).docs.find((q) => q.id === inquiryID)
          ?.messageState,
        "unavailable",
        "blank reference cannot prove unique inquiry ownership",
      );
      await assert.rejects(() => readAccessMessages(p, customer, inquiryID, query), {
        status: 409,
      });
    } finally {
      await pool.query("UPDATE inquiries SET reference=$2 WHERE id=$1", [inquiryID, reference]);
      await pool.query("UPDATE support_conversations SET inquiry_links=$2::jsonb WHERE id=$1", [
        conversationID,
        JSON.stringify([{ reference }]),
      ]);
    }
  }
  for (const id of [2147483648, Number.MAX_SAFE_INTEGER])
    await assert.rejects(
      () => readAccessMessages(p, customer, id, query),
      { status: 404 },
      "safe integer beyond PostgreSQL int4 is an absent inquiry, not a storage failure",
    );
  assert.deepEqual(await databaseFingerprints(pool), before);
}
