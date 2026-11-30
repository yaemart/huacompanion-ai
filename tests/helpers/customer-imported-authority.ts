import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import {
  executeImportedRevokeWithinTransaction,
  previewImportedRevoke,
} from "../../src/server/customer/access-imported";
import { readStaffAccess } from "../../src/server/customer/access-staff";
import { importedFixture } from "./customer-imported-cases";
import { cutoverFixture } from "./customer-cutover-fixture";
import { databaseFingerprints } from "./database-fingerprints";
export async function importedAuthority(p: Payload, admin: Staff, actor: StaffAccessActor) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const f = await importedFixture(p, admin, actor);
  const team = await p.create({ collection: "teams", data: { name: "Fictional D2b scoped team" } });
  await p.update({
    collection: "inquiries",
    id: f.inquiry.id,
    req: { user: { ...admin, collection: "staff" } },
    data: { team: team.id },
  });
  const password = randomUUID();
  const manager = await p.create({
    collection: "staff",
    context: { allowLocalStaffSetup: true },
    data: {
      name: "Fictional D2b scoped manager",
      email: randomUUID() + "@example.invalid",
      password,
      role: "manager",
      team: team.id,
      active: true,
    },
  });
  const login = await p.login({ collection: "staff", data: { email: manager.email, password } });
  const identity = {
    id: manager.id,
    headers: new Headers({ authorization: "JWT " + login.token }),
  };
  const preview = await previewImportedRevoke(p, identity, f.customer.id, f.links[0].id);
  const foreign = await cutoverFixture(p, admin, actor, false);
  const rejected = async (fn: () => Promise<unknown>, status: number) => {
    const before = await databaseFingerprints(pool);
    await assert.rejects(fn, { status });
    assert.deepEqual(await databaseFingerprints(pool), before);
  };
  await rejected(
    () =>
      readStaffAccess(
        p,
        identity,
        foreign.customer.id,
        { kind: "inquiry", id: foreign.inquiry.id },
        { page: 1, limit: 25 },
      ),
    404,
  );
  await pool.query("UPDATE service_cases SET inquiry_id=$2 WHERE id=$1", [
    f.serviceCase!.id,
    foreign.inquiry.id,
  ]);
  try {
    await rejected(() => previewImportedRevoke(p, identity, f.customer.id, f.links[0].id), 404);
    await rejected(
      () =>
        accessTransaction(p, "write", (req) =>
          executeImportedRevokeWithinTransaction(
            p,
            identity,
            { ...f.revoke, expectedActorID: manager.id, expectedDigest: preview.expectedDigest },
            req,
          ),
        ),
      404,
    );
    await rejected(() => previewImportedRevoke(p, actor, f.customer.id, f.links[0].id), 409);
  } finally {
    await pool.query("UPDATE service_cases SET inquiry_id=$2 WHERE id=$1", [
      f.serviceCase!.id,
      f.inquiry.id,
    ]);
  }
  const mine = { ...f.revoke, expectedActorID: manager.id };
  await accessTransaction(p, "write", (req) =>
    executeImportedRevokeWithinTransaction(p, identity, mine, req),
  );
  await p.update({
    collection: "inquiries",
    id: f.inquiry.id,
    req: { user: { ...admin, collection: "staff" } },
    data: { team: null },
  });
  await rejected(
    () =>
      accessTransaction(p, "write", (req) =>
        executeImportedRevokeWithinTransaction(p, identity, mine, req),
      ),
    404,
  );
  const recovery = await importedFixture(p, admin, actor);
  const dir = await mkdtemp(join(tmpdir(), "hua-d2b-replay-"));
  try {
    const file = join(dir, "input.json");
    await writeFile(
      file,
      JSON.stringify({
        id: actor.id,
        authorization: actor.headers.get("authorization"),
        command: recovery.revoke,
      }),
      { mode: 0o600 },
    );
    const child = promisify(execFile);
    await assert.rejects(
      () =>
        child(
          process.execPath,
          [
            "--import",
            "tsx",
            "tests/helpers/customer-imported-replay-child.ts",
            file,
            "lose-response",
          ],
          { env: process.env, maxBuffer: 4000000 },
        ),
      { code: 23 },
    );
    const before = await databaseFingerprints(pool);
    const result = await child(
      process.execPath,
      ["--import", "tsx", "tests/helpers/customer-imported-replay-child.ts", file, "replay"],
      { env: process.env, maxBuffer: 4000000 },
    );
    const line = result.stdout.split("\n").find((l) => l.startsWith("IMPORTED_REPLAY:"));
    assert.ok(line);
    const receipts = JSON.parse(line.slice("IMPORTED_REPLAY:".length));
    assert.equal(receipts.length, 2);
    assert.ok(receipts.every((r: { replayed: boolean }) => r.replayed));
    assert.deepEqual(await databaseFingerprints(pool), before);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
  console.log(
    "PASS D2b current all-target scope, lost-scope replay denial and fresh-process post-COMMIT response recovery",
  );
}
