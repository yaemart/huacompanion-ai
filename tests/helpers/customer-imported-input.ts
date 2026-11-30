import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { parseAccessCommand } from "../../src/server/customer/access-input";
import {
  previewImportedRevoke,
  executeImportedRevokeWithinTransaction,
} from "../../src/server/customer/access-imported";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeCutoverWithinTransaction } from "../../src/server/customer/access-cutover";
import { cutoverFixture } from "./customer-cutover-fixture";
export async function importedInputGuards(p: Payload, admin: Staff, actor: StaffAccessActor) {
  const failures: unknown[] = [];
  const f = await cutoverFixture(p, admin, actor);
  await accessTransaction(p, "cutover", (req) =>
    executeCutoverWithinTransaction(p, actor, f.command, req),
  );
  const preview = await previewImportedRevoke(p, actor, f.customer.id, f.links[0].id);
  const command = {
    action: "revoke-imported-link",
    customerID: f.customer.id,
    legacyLinkID: f.links[0].id,
    expectedDigest: preview.expectedDigest,
    operationKey: randomUUID(),
    expectedActorID: admin.id,
    reason: "Fictional imported guard verification",
  };
  try {
    assert.throws(() => parseAccessCommand(Object.assign(new Date(), command)), { status: 400 });
  } catch (e) {
    failures.push(e);
  }
  try {
    await assert.rejects(() => executeImportedRevokeWithinTransaction(p, actor, command, {}), {
      status: 503,
    });
  } catch (e) {
    failures.push(e);
  }
  const tx = await p.db.beginTransaction();
  assert.ok(tx);
  try {
    await assert.rejects(
      () => executeImportedRevokeWithinTransaction(p, actor, command, { transactionID: tx }),
      { status: 503 },
    );
  } finally {
    await p.db.rollbackTransaction(tx);
  }
  if (failures.length)
    throw new AggregateError(failures, "D2b strict input and real transaction guards");
}
