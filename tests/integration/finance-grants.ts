import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import pg from "pg";
import { financePreflight } from "../helpers/finance-preflight.mjs";

await financePreflight();
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const empty = await db.query(
    "SELECT to_regclass('public.finance_grants') AS grants, to_regclass('public.finance_roster') AS roster",
  );
  assert.deepEqual(
    empty.rows[0],
    { grants: "finance_grants", roster: "finance_roster" },
    "FIN01 requires independent roster and scoped grants",
  );
  assert.equal((await db.query("SELECT * FROM finance_roster")).rowCount, 0);
  const { getPayload, handleEndpoints } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { quoteConfirmFixture } = await import("../helpers/quote-confirm-fixture");
    const { customerAccessWriteToken } = await import("../../src/server/customer/access-trusted");
    const { businessTransaction } = await import("../../src/server/business/service");
    const { authenticateNativeStaff } = await import("../../src/server/crm/access");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { financeCommand, customerFundsCommand, readFinanceReceipt } =
      await import("../../src/server/finance/commands");
    const { requireStaffGrant, requireCustomerGrant } =
      await import("../../src/server/finance/grants");
    const { sql } = await import("@payloadcms/db-postgres");
    const { upgrade, restore, downgradeGrants } =
      await import("../helpers/finance-storage-fixture");
    const f = await quoteConfirmFixture(p);
    const { admin, password, team, foreignCase, neighbor, at } = f.x.f;
    const caseID = f.x.saved.case;
    const expectedCaseRevision = (await p.findByID({ collection: "service-cases", id: caseID }))
      .revision;
    const targetCustomerID = f.customer.account.id;
    const make = async (email = randomUUID() + "@example.invalid") =>
      p.create({
        collection: "staff",
        user: admin,
        data: {
          name: "Fictional finance",
          role: "finance",
          team: team.id,
          password,
          email,
          active: true,
        },
      });
    const employee = await make(f.customer.account.email);
    const alias = await make();
    const own = await make();
    const login = async (email: string) => {
      const res = await handleEndpoints({
        config: p.config,
        request: new Request("http://127.0.0.1:3201/api/staff/login", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ email, password }),
        }),
      });
      assert.equal(res.status, 200);
      return authenticateNativeStaff(
        p,
        new Headers({
          cookie: res.headers.get("set-cookie")!.split(";")[0],
          origin: process.env.APP_URL!,
        }),
      );
    };
    const boss = await login(admin.email);
    const worker = await login(employee.email);
    const second = await login(alias.email);
    const status = (n: number) => (e: unknown) =>
      e instanceof Error && Reflect.get(e, "status") === n;
    const base = {
      protocol: "finance-v1",
      operationKey: randomUUID(),
      expectedActorID: admin.id,
      grantRevision: 0,
    };
    const personID = randomUUID();
    const manager = randomUUID();
    const rosterRef = randomUUID();
    const bind = {
      ...base,
      action: "bind-person",
      personID,
      rosterRef,
      targetStaffID: employee.id,
    };
    const send = (cmd: unknown) => financeCommand(p, boss, cmd);
    const read = (key: string) => readFinanceReceipt(p, { kind: "staff", user: boss }, key);
    const snapshot = async () =>
      (
        await db.query(`SELECT (SELECT count(*) FROM finance_events) events,
      (SELECT count(*) FROM finance_receipts) receipts,(SELECT count(*) FROM finance_grant_audits) audits,
      (SELECT count(*) FROM finance_grants) grants,(SELECT count(*) FROM finance_staff_bindings) bindings`)
      ).rows[0];
    const denied = async (call: () => Promise<unknown>, code: number) => {
      const before = await snapshot();
      await assert.rejects(call(), status(code));
      assert.deepEqual(await snapshot(), before);
    };
    await upgrade(db, "grants");
    await denied(() => send(bind), 403);
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_roster(staff_id,person_id,roster_ref,team_id,authority)
        VALUES(${admin.id},${manager},${rosterRef},${team.id},true),
        (${employee.id},${personID},${rosterRef},${team.id},false),
        (${alias.id},${personID},${rosterRef},${team.id},false),
        (${own.id},${manager},${rosterRef},${team.id},false)`);
      await query(sql`INSERT INTO finance_staff_bindings(staff_id,person_id,roster_ref,bound_by_id)
        VALUES(${admin.id},${manager},${rosterRef},${f.x.f.manager.id}),(${own.id},${manager},${rosterRef},${f.x.f.manager.id})`);
    });
    await denied(() => send({ ...bind, personID: manager, targetStaffID: own.id }), 403);
    await denied(() => send({ ...bind, rosterRef: randomUUID() }), 403);
    await denied(() => send({ ...bind, expectedActorID: employee.id }), 403);
    await denied(() => send({ ...bind, reviewer: 42 }), 400);
    await denied(() => financeCommand(p, { ...boss }, bind), 401);
    const [a, b] = await Promise.all([send(bind), send(bind)]);
    assert.deepEqual(a, b);
    assert.equal((await snapshot()).events, "1");
    assert.equal(JSON.stringify(a).includes(personID), false);
    await denied(() => send({ ...bind, targetStaffID: alias.id }), 409);
    await send({ ...bind, targetStaffID: alias.id, operationKey: randomUUID() });
    await denied(
      () => readFinanceReceipt(p, { kind: "staff", user: worker }, bind.operationKey),
      404,
    );
    const period = { startsAt: at(-1), expiresAt: at(4) };
    const grant = {
      ...base,
      ...period,
      action: "grant-staff",
      targetStaffID: employee.id,
      personID,
      teamID: team.id,
      scopeCaseID: caseID,
      payee: { kind: "company" as const },
      capability: "verify-payment" as const,
      operationKey: randomUUID(),
    };
    await denied(() => send({ ...grant, targetStaffID: own.id, personID: manager }), 403);
    await denied(() => send({ ...grant, scopeCaseID: foreignCase.c.id }), 404);
    await denied(() => send({ ...grant, scopeCaseID: null }), 403);
    await denied(() => send({ ...grant, expiresAt: at(-0.5) }), 409);
    await denied(() => send({ ...grant, payee: { kind: "provider", id: 1 } }), 404);
    const scope = { caseID, teamID: team.id, payee: grant.payee, capability: grant.capability };
    const check = (
      target: Parameters<typeof requireStaffGrant>[2] = scope,
      actor = worker,
      author: number = admin.id,
    ) => financeStorage(p, true, (ctx) => requireStaffGrant(ctx, actor, target, author));
    await denied(() => check(), 403);
    const adapter = p.db as unknown as PostgresAdapter;
    const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
    let committed = false;
    adapter.drizzle.transaction = (async (fn, options) => {
      if (committed && options?.accessMode === "read only")
        throw Error("independent check unavailable");
      const value = await transaction(fn as never, options);
      if (options?.accessMode === "read write") {
        committed = true;
        throw Error("lost real commit response");
      }
      return value;
    }) as typeof transaction;
    try {
      await assert.rejects(
        send(grant),
        (e) => status(503)(e) && Reflect.get(e as object, "outcome") === "commit-unknown",
      );
    } finally {
      adapter.drizzle.transaction = transaction;
    }
    assert.ok(committed);
    const durable = await read(grant.operationKey);
    assert.deepEqual(await send(grant), durable);
    assert.equal((await snapshot()).events, "3");
    assert.deepEqual(
      await readFinanceReceipt(
        p,
        { kind: "staff", user: await login(admin.email) },
        grant.operationKey,
      ),
      durable,
    );
    await denied(() => send({ ...grant, operationKey: randomUUID(), grantRevision: 1 }), 409);
    await check();
    await denied(() => check(scope, worker, alias.id), 403);
    await denied(
      () => financeStorage(p, true, (ctx) => requireStaffGrant(ctx, worker, scope)),
      403,
    );
    await denied(() => check(scope, second), 403);
    await denied(() => check({ ...scope, capability: "allocate" }), 403);
    await denied(() => check({ ...scope, caseID: neighbor.c.id }), 403);
    await denied(() => check({ ...scope, payee: { kind: "provider", id: 1 } }), 403);
    await denied(() => check({ ...scope, teamID: team.id + 1 }), 404);
    await denied(() => send({ ...grant, capability: "allocate" }), 409);
    const revoke = {
      ...base,
      operationKey: randomUUID(),
      action: "revoke-staff",
      grantID: durable.objectID,
      grantRevision: durable.revision,
      targetStaffID: employee.id,
      personID,
      reason: "Fictional authority revoked",
    };
    await denied(() => send({ ...revoke, grantRevision: 99 }), 409);
    await db.query(
      "ALTER TABLE finance_grant_audits ADD CONSTRAINT injected_failure CHECK(false) NOT VALID",
    );
    try {
      await denied(() => send(revoke), 503);
    } finally {
      await db.query("ALTER TABLE finance_grant_audits DROP CONSTRAINT injected_failure");
    }
    await check();
    const wait = async () => {
      const until = Date.now() + 8000;
      while (
        !(
          await db.query(`SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726271
        AND database=(SELECT oid FROM pg_database WHERE datname=current_database()) AND NOT granted AND cardinality(pg_blocking_pids(pid))>0`)
        ).rowCount
      ) {
        assert.ok(Date.now() < until, "observe a PG waiter on the outer lock");
        await new Promise((r) => setTimeout(r, 10));
      }
    };
    const launchWriter = Promise.withResolvers<void>();
    const removal = launchWriter.promise.then(() => send(revoke));
    await financeStorage(p, true, async (ctx) => {
      launchWriter.resolve();
      await wait();
      await requireStaffGrant(ctx, worker, scope, admin.id);
    });
    assert.deepEqual(await removal, await send(revoke));
    await denied(() => check(), 403);
    await denied(() => read(grant.operationKey), 404);
    await denied(() => send(grant), 404);
    const next = await send({ ...grant, operationKey: randomUUID(), grantRevision: 2 });
    const { grantInTransaction } = await import("../../src/server/finance/transaction");
    const { parseFinance } = await import("../../src/lib/finance/protocol");
    const launchReader = Promise.withResolvers<void>();
    const late = launchReader.promise.then(() => assert.rejects(check(), status(403)));
    await financeStorage(p, false, async (ctx) => {
      await grantInTransaction(
        ctx,
        boss,
        parseFinance({
          ...revoke,
          grantID: next.objectID,
          grantRevision: 3,
          operationKey: randomUUID(),
        }),
      );
      launchReader.resolve();
      await wait();
    });
    await late;
    const { quoteV3Transaction } = await import("../../src/server/business/quote-v3-transaction");
    const { deliveryContext } = await import("../../src/server/delivery/resource-transaction");
    const rolledBack = { ...grant, operationKey: randomUUID(), grantRevision: 4 };
    const unchanged = await snapshot();
    await assert.rejects(
      quoteV3Transaction(p, async (req) => {
        const ctx = await deliveryContext(p, req);
        const receipt = await grantInTransaction(ctx, boss, parseFinance(rolledBack));
        assert.equal(receipt.operationKey, rolledBack.operationKey);
        throw Error("abort enclosing quote");
      }),
      /abort enclosing quote/,
    );
    assert.deepEqual(await snapshot(), unchanged);
    await denied(() => read(rolledBack.operationKey), 404);
    const scheduled = { ...grant, operationKey: randomUUID(), grantRevision: 4, startsAt: at(2) };
    const future = await send(scheduled);
    assert.deepEqual(await read(scheduled.operationKey), future);
    await denied(() => check(), 403);
    console.log(
      "PASS FIN01/08 roster, self/alias, scope, conflicting replay, real commit loss, audit rollback and both PG lock orders",
    );
    // A suspended target cannot exercise or receive a grant, but the administrator can still revoke it.
    const suspend = (active: boolean) =>
      p.update({ collection: "staff", id: employee.id, user: admin, data: { active } });
    const issued = await send({
      ...grant,
      operationKey: randomUUID(),
      grantRevision: 5,
      expiresAt: at(1),
    });
    await suspend(false);
    await denied(
      () =>
        send({ ...grant, capability: "allocate", operationKey: randomUUID(), grantRevision: 6 }),
      404,
    );
    const suspendedRevoke = {
      ...revoke,
      operationKey: randomUUID(),
      grantID: issued.objectID,
      grantRevision: 6,
    };
    assert.equal((await send(suspendedRevoke)).resultCode, "revoked");
    await suspend(true);
    const resumed = await login(employee.email);
    await denied(() => check(scope, resumed), 403);
    await denied(() => read(issued.operationKey), 404);
    await p.update({
      collection: "staff",
      id: alias.id,
      user: admin,
      data: { additionalRoles: ["admin"] },
    });
    await denied(
      () =>
        send({
          ...grant,
          targetStaffID: alias.id,
          operationKey: randomUUID(),
          capability: "manage-grants",
        }),
      403,
    );
    console.log(
      "PASS original quote rollback, revoke during suspension, no revival on return, no delegated administrator",
    );
    const customer = {
      ...base,
      ...period,
      caseID,
      targetCustomerID,
      expectedCaseRevision,
      action: "grant-customer",
      operationKey: randomUUID(),
      capability: "view-funds" as const,
    };
    const view = (capability: Parameters<typeof requireCustomerGrant>[3] = "view-funds") =>
      financeStorage(p, true, (ctx) => requireCustomerGrant(ctx, f.principal, caseID, capability));
    await denied(() => view(), 403);
    await denied(() => send({ ...customer, expectedCaseRevision: expectedCaseRevision + 1 }), 409);
    const first = await send(customer);
    await denied(() => send({ ...customer, operationKey: randomUUID(), grantRevision: 1 }), 409);
    await view();
    await denied(() => view("submit-payment-evidence"), 403);
    await denied(() => view("authorize-transfer"), 403);
    await denied(
      () =>
        readFinanceReceipt(p, { kind: "customer", customer: f.principal }, customer.operationKey),
      404,
    );
    await denied(() => customerFundsCommand(p, f.principal, { ...customer }), 400);
    const evidence = {
      action: "submit-payment-evidence",
      protocol: "finance-v1",
      operationKey: randomUUID(),
      caseID,
      expectedCustomerID: targetCustomerID,
      expectedCaseRevision,
      objectID: null,
      expectedRevision: 0,
      amountMinor: 1,
      currency: "CNY",
      occurredAt: at(-1),
      payee: grant.payee,
      evidence: { source: "bank", reference: randomUUID(), contentDigest: "a".repeat(64) },
    };
    await denied(() => customerFundsCommand(p, f.principal, evidence), 403);
    await send({
      ...customer,
      operationKey: randomUUID(),
      capability: "submit-payment-evidence",
      grantRevision: 1,
    });
    await view("submit-payment-evidence");
    await denied(() => customerFundsCommand(p, f.principal, evidence), 503);
    await send({
      ...customer,
      operationKey: randomUUID(),
      capability: "authorize-transfer",
      grantRevision: 2,
    });
    await view("authorize-transfer");
    const source = f.view!.source;
    await businessTransaction(p, (req) =>
      p.update({
        collection: "customer-grant-sources",
        req,
        id: source.id,
        context: { customerAccessWriteToken },
        data: {
          revokedAt: new Date().toISOString(),
          revokedBy: admin.id,
          revocationReason: "Fictional revocation of view",
        },
      }),
    );
    await denied(() => view(), 404);
    await denied(() => read(customer.operationKey), 404);
    await businessTransaction(p, (req) =>
      p.create({
        collection: "customer-grant-sources",
        req,
        context: { customerAccessWriteToken },
        data: {
          grant: f.view!.grant.id,
          kind: "independent",
          evidence: "New verified view grant",
          reason: "Fictional replacement view",
          createdBy: admin.id,
          grantedAt: new Date().toISOString(),
        },
      }),
    );
    await denied(() => view(), 403);
    await denied(() => view("authorize-transfer"), 403);
    await denied(() => read(customer.operationKey), 404);
    const fresh = await send({ ...customer, operationKey: randomUUID(), grantRevision: 3 });
    await view();
    await denied(() => view("submit-payment-evidence"), 403);
    await send({
      ...base,
      caseID,
      targetCustomerID,
      expectedCaseRevision,
      operationKey: randomUUID(),
      grantID: fresh.objectID,
      grantRevision: 4,
      action: "revoke-customer",
      reason: "Explicit revocation",
    });
    await denied(() => view(), 403);
    assert.notEqual(first.objectID, fresh.objectID);
    await db.query("BEGIN");
    try {
      await assert.rejects(downgradeGrants(db), /Preserve finance grants/);
    } finally {
      await db.query("ROLLBACK");
    }
    await restore(db);
    await db.query("ALTER TABLE finance_receipts DISABLE TRIGGER finance_append");
    try {
      await db.query(
        "UPDATE finance_receipts SET signature=repeat('0',64) WHERE operation_key=$1",
        [bind.operationKey],
      );
    } finally {
      await db.query("ALTER TABLE finance_receipts ENABLE TRIGGER finance_append");
    }
    await denied(() => read(bind.operationKey), 503);
    console.log(
      "PASS independent customer rights, no resurrection, same email, private receipts, tamper refusal, upgrade and restore",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);
