import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { authenticateCrm } from "../../src/server/crm/access";
import { linkCustomerInquiry, revokeCustomerInquiry } from "../../src/server/customer/service";
import { businessCase, businessCustomer } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";
export async function bindingReview(p: Payload, admin: Staff, actor: StaffAccessActor) {
  const user = await authenticateCrm(p, actor.headers),
    pool = (p.db as unknown as PostgresAdapter).pool;
  const failures: unknown[] = [];
  for (const action of ["link", "revoke"] as const) {
    const f = await businessCase(p, admin),
      a = await businessCustomer(p, false),
      b = await businessCustomer(p, false);
    const email = a.account.email;
    await p.update({
      collection: "customer-accounts",
      id: a.account.id,
      data: { email: randomUUID() + "@example.invalid" },
    });
    await p.update({ collection: "customer-accounts", id: b.account.id, data: { email } });
    const input = {
      inquiryID: f.inquiry.id,
      email,
      reason: "Fictional frozen verified customer identity",
      expectedCustomerID: a.account.id,
    };
    if (action === "revoke")
      await linkCustomerInquiry(p, user, { ...input, expectedCustomerID: undefined });
    const before = await databaseFingerprints(pool);
    try {
      await assert.rejects(
        () =>
          action === "link"
            ? linkCustomerInquiry(p, user, input)
            : revokeCustomerInquiry(p, user, input),
        { status: 409 },
      );
      assert.deepEqual(await databaseFingerprints(pool), before);
      console.log(
        "PASS D3a1 review " + action + " rejects reassigned verified email with zero writes",
      );
    } catch (e) {
      failures.push(e);
      console.error("FAIL D3a1 review " + action + " verified-customer binding");
    }
  }
  if (failures.length) throw new AggregateError(failures, "D3a1 customer binding review");
}
