import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Staff } from "../../payload-types";
import type { CrmActor } from "../../src/server/crm/access";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";

await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const enums = (
    await db.query(`SELECT typname FROM pg_enum e JOIN pg_type t ON t.oid=e.enumtypid
    WHERE t.typname IN ('enum_staff_role','enum_staff_additional_roles') AND enumlabel='finance' ORDER BY typname`)
  ).rows;
  assert.deepEqual(
    enums.map((r) => r.typname),
    ["enum_staff_additional_roles", "enum_staff_role"],
    "FIN01 requires both native finance role enums",
  );
  const { getPayload, handleEndpoints } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { sql } = await import("@payloadcms/db-postgres");
    const { authenticateCrm, currentNativeActor } = await import("../../src/server/crm/access");
    const { authenticateFinance, currentFinanceActor, financePersonID } =
      await import("../../src/server/finance/identity");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { upgrade, downgradeIdentity, restore } =
      await import("../helpers/finance-storage-fixture");
    const { isOperator, isAdmin } = await import("../../src/cms/access");
    const password = randomUUID();
    const create = (role: Staff["role"], additionalRoles: Staff["additionalRoles"] = []) =>
      p.create({
        collection: "staff",
        context: { allowLocalStaffSetup: true },
        data: {
          name: "Fictional employee",
          email: randomUUID() + "@example.invalid",
          password,
          active: true,
          role,
          additionalRoles,
        },
      });
    const boss = await create("admin");
    const admin = { ...boss, collection: "staff" as const };
    const existing = await create("operations", ["editor"]);
    await upgrade(db, true);
    const login = async (user: Staff) => {
      const response = await handleEndpoints({
        config: p.config,
        request: new Request("http://127.0.0.1:3201/api/staff/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email: user.email, password }),
        }),
      });
      assert.equal(response.status, 200);
      const cookie = response.headers.get("set-cookie")?.split(";")[0];
      assert.ok(cookie);
      return new Headers({ cookie, origin: process.env.APP_URL! });
    };
    const status = (value: number) => (error: unknown) =>
      error instanceof Error && Reflect.get(error, "status") === value;
    const check = (actor: CrmActor) =>
      financeStorage(p, true, (ctx) => currentFinanceActor(ctx, actor));
    const rejectDown = async () => {
      await db.query("BEGIN");
      try {
        await assert.rejects(downgradeIdentity(db), /Preserve finance identities/);
      } finally {
        await db.query("ROLLBACK");
      }
    };
    const mixed = await create("operations", ["finance"]);
    await rejectDown();
    const only = await create("finance");
    const other = await create("finance");
    const onlyHeaders = await login(only);
    const mixedHeaders = await login(mixed);
    const actor = await authenticateFinance(p, onlyHeaders);
    const second = await authenticateFinance(p, mixedHeaders);
    const otherActor = await authenticateFinance(p, await login(other));
    assert.equal(isOperator(actor), false);
    assert.equal(isAdmin(actor), false);
    await assert.rejects(authenticateCrm(p, onlyHeaders), status(403));
    await assert.rejects(
      financeStorage(p, true, (ctx) => currentNativeActor(p, actor, ctx.req)),
      status(403),
    );
    const crm = await authenticateCrm(p, mixedHeaders);
    assert.equal(
      (await financeStorage(p, true, (ctx) => currentNativeActor(p, crm, ctx.req))).id,
      mixed.id,
    );
    // Wrapping a reader must not change native identity. Replacing the auth provider must.
    const reader = new Proxy(p, {});
    const replaced = new Proxy(p, {
      get(target, key) {
        if (key === "auth") return p.auth.bind(p);
        return Reflect.get(target, key);
      },
    });
    await financeStorage(p, true, async (ctx) => {
      assert.equal((await currentNativeActor(reader, crm, ctx.req)).id, mixed.id);
      await assert.rejects(currentNativeActor(replaced, crm, ctx.req), status(401));
      await assert.rejects(currentFinanceActor({ ...ctx, p: replaced }, actor), status(401));
    });
    await assert.rejects(authenticateFinance(p, new Headers()), status(401));
    await assert.rejects(authenticateFinance(p, await login(existing)), status(403));
    await assert.rejects(authenticateFinance(p, await login(boss)), status(403));
    // A second admin keeps the last-admin check from masking an illicit self-assignment.
    await create("admin");
    const authorityBefore = await databaseFingerprints(db);
    for (const data of [
      { additionalRoles: ["finance"] },
      { role: "finance" },
      { active: false, additionalRoles: ["finance"] },
      { active: false, role: "finance" },
    ] satisfies Partial<Staff>[]) {
      await assert.rejects(
        p.update({ collection: "staff", id: boss.id, user: admin, data }),
        status(403),
        "FIN01 reject self-assignment " + JSON.stringify(data),
      );
      assert.deepEqual(await databaseFingerprints(db), authorityBefore);
    }
    console.log(
      "PASS FIN01 native 200, finance-only CRM 403, dual roles, no inherited finance or self-assignment",
    );

    const person = randomUUID();
    const roster = randomUUID();
    const bind = (staffID: number) =>
      financeStorage(p, false, (ctx) =>
        ctx.query(sql`INSERT INTO finance_staff_bindings
      (staff_id,person_id,roster_ref,bound_by_id) VALUES (${staffID},${person},${roster},${boss.id})`),
      );
    await assert.rejects(check(actor), status(403));
    await bind(only.id);
    await bind(mixed.id);
    const before = await databaseFingerprints(db);
    await assert.rejects(check(otherActor), status(403));
    await assert.rejects(check({ ...actor }), status(401));
    const original = actor.id;
    actor.id = otherActor.id;
    try {
      await assert.rejects(check(actor), status(401));
    } finally {
      actor.id = original;
    }
    assert.equal((await check(actor)).id, only.id);
    assert.equal((await check(second)).id, mixed.id);
    await financeStorage(p, true, async (ctx) => {
      assert.equal(await financePersonID(ctx, mixed.id), person);
      assert.equal(await financePersonID(ctx, only.id), person);
    });
    assert.ok(!JSON.stringify(await check(actor)).includes(person));
    await assert.rejects(
      p.find({ collection: "finance-staff-bindings", overrideAccess: true }),
      /受信事务/,
    );
    await assert.rejects(
      p.create({ collection: "finance-staff-bindings", data: {} as never, overrideAccess: true }),
      /受信事务/,
    );
    for (const statement of [
      "INSERT INTO finance_staff_bindings DEFAULT VALUES",
      "UPDATE finance_staff_bindings SET person_id='x'",
      "DELETE FROM finance_staff_bindings",
      "TRUNCATE finance_staff_bindings,finance_grants,finance_grant_audits",
    ])
      await assert.rejects(db.query(statement), /owned transaction/);
    await assert.rejects(
      bind(only.id),
      (e) => e instanceof Error && String(e.cause).includes("duplicate key"),
    );
    await rejectDown();
    assert.deepEqual(await databaseFingerprints(db), before);
    console.log(
      "PASS FIN01 missing binding, forged/switched actor, two accounts one person, private immutable bindings, zero writes",
    );

    const staleHeaders = await login(only);
    const stale = await authenticateFinance(p, staleHeaders);
    const expired = await db.query(
      "UPDATE staff_sessions SET expires_at=now()-interval '1 minute' WHERE _parent_id=$1 AND id=$2",
      [only.id, Reflect.get(stale, "_sid")],
    );
    assert.equal(expired.rowCount, 1);
    await assert.rejects(check(stale), status(401), "FIN01 expired native SID with unexpired JWT");
    await assert.rejects(authenticateFinance(p, staleHeaders), status(401));
    const logout = await handleEndpoints({
      config: p.config,
      request: new Request("http://127.0.0.1:3201/api/staff/logout", {
        method: "POST",
        headers: onlyHeaders,
      }),
    });
    assert.equal(logout.status, 200);
    await assert.rejects(check(actor), status(401));
    const relogged = await authenticateFinance(p, await login(only));
    await assert.rejects(check(actor), status(401));
    assert.equal((await check(relogged)).id, only.id);
    async function waitForAuthorityLock() {
      const until = Date.now() + 10000;
      while (
        !(
          await db.query(`SELECT 1 FROM pg_locks WHERE locktype='advisory' AND NOT granted AND objid=726281
        AND database=(SELECT oid FROM pg_database WHERE datname=current_database())`)
        ).rowCount
      ) {
        assert.ok(Date.now() < until, "expected a real blocked staff/finance transaction");
        await new Promise((resolve) => setTimeout(resolve, 10));
      }
    }
    // Reader owns the shared locks first. The staff change cannot invalidate a half-read.
    let removal: Promise<unknown> | undefined;
    await financeStorage(p, true, async (ctx) => {
      removal = p.update({
        collection: "staff",
        id: mixed.id,
        user: admin,
        data: { additionalRoles: [] },
      });
      await waitForAuthorityLock();
      assert.equal((await currentFinanceActor(ctx, second)).id, mixed.id);
    });
    await removal;
    await assert.rejects(check(second), status(401));
    await assert.rejects(authenticateFinance(p, await login(mixed)), status(403));

    // Writer commits suspension first. Even a previously authenticated reader must fail.
    const block = await p.db.beginTransaction();
    assert.ok(block);
    let rejected: Promise<void>;
    try {
      await p.update({
        collection: "staff",
        id: only.id,
        req: { user: admin, transactionID: block },
        data: { active: false },
      });
      rejected = assert.rejects(check(relogged), status(401));
      await waitForAuthorityLock();
      await p.db.commitTransaction(block);
    } catch (error) {
      await p.db.rollbackTransaction(block);
      throw error;
    }
    await rejected;
    console.log(
      "PASS FIN01 expires_at independent of JWT, role removal and suspension in both lock orders",
    );
    await assert.rejects(authenticateFinance(p, onlyHeaders), status(401));
    await restore(db);
    console.log(
      "PASS FIN01 logout, re-login, removal of additional role, suspension, populated upgrade and PG15 restore",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);
