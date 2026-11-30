import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeImportedRevokeWithinTransaction } from "../../src/server/customer/access-imported";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const input = JSON.parse(await readFile(process.argv[2], "utf8"));
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
const actor = { id: input.id, headers: new Headers({ authorization: input.authorization }) };
const receipts = await accessTransaction(p, "write", (req) =>
  executeImportedRevokeWithinTransaction(p, actor, input.command, req),
);
if (process.argv[3] === "lose-response") process.exit(23);
assert.ok(receipts.every((r) => r.replayed));
console.log("IMPORTED_REPLAY:" + JSON.stringify(receipts));
await p.destroy();
process.exit(0);
