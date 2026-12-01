import assert from "node:assert/strict";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import * as service from "../../src/server/customer/access-staff";
import { businessCase, businessCustomer } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
export async function lookupCases(p: Payload, admin: Staff, actor: StaffAccessActor) {
  assert.equal(
    typeof (service as unknown as Record<string, unknown>).resolveAccessCustomer,
    "function",
    "D3a scoped lookup missing",
  );
  const resolve = (
    service as typeof service & {
      resolveAccessCustomer: (
        p: Payload,
        a: StaffAccessActor,
        t: { kind: "inquiry"; id: number },
        email: string,
      ) => Promise<{ customerID: number; maskedEmail: string; track: string }>;
    }
  ).resolveAccessCustomer;
  const f = await businessCase(p, admin),
    c = await businessCustomer(p),
    old = await businessCustomer(p, false);
  const pool = (p.db as unknown as PostgresAdapter).pool,
    before = await databaseFingerprints(pool);
  const result = await resolve(
    p,
    actor,
    { kind: "inquiry", id: f.inquiry.id },
    " " + c.account.email.toUpperCase() + " ",
  );
  assert.equal(result.customerID, c.account.id);
  assert.equal(result.track, "v1");
  assert.notEqual(result.maskedEmail, c.account.email);
  assert.deepEqual(Object.keys(result).sort(), ["customerID", "maskedEmail", "track"].sort());
  assert.equal(
    (await resolve(p, actor, { kind: "inquiry", id: f.inquiry.id }, old.account.email)).track,
    "legacy",
  );
  await assert.rejects(
    () => resolve(p, actor, { kind: "inquiry", id: 2147483647 }, c.account.email),
    { status: 404 },
  );
  await assert.rejects(
    () => resolve(p, actor, { kind: "inquiry", id: f.inquiry.id }, "unknown@example.invalid"),
    { status: 404 },
  );
  assert.deepEqual(await databaseFingerprints(pool), before);
}
