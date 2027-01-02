import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import pg from "pg";
import type { Payload } from "payload";
import { financePreflight } from "../helpers/finance-preflight.mjs";
import type { Action, Capability } from "../../src/server/operating/access";
import type { Context } from "../../src/server/operating/store";

await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-operating-access");

async function selfPayScope(p: Payload, db: pg.Client) {
  const { withOperatingScope, requireOperatingScope } =
    await import("../../src/server/operating/access");
  assert.equal(typeof requireOperatingScope, "function");
  const { upgradeOperatingAccess } = await import("../../src/server/operating/access-schema");
  const { financeStorage } = await import("../../src/server/finance/storage");
  const { allocationFixture } = await import("../helpers/finance-allocate-fixture");
  const { businessGrant } = await import("../helpers/customer-business-fixture");
  const { sql } = await import("@payloadcms/db-postgres");
  await financeStorage(p, false, upgradeOperatingAccess);
  await financeStorage(p, false, upgradeOperatingAccess);
  const a = await allocationFixture(p, db);
  const { boss, actor, independent, body, principal, x } = a.f;
  const { team } = x.f;
  const ctx = { p, user: boss };
  const payer = { id: body.expectedCustomerID, principal };
  const another = (label: string) =>
    allocationFixture(p, db, false, team, undefined, undefined, undefined, {
      label,
      payer,
      beforeConfirm: async (f) => {
        for (const capability of ["view", "confirm-quote"] as const)
          await businessGrant(p, f.admin, payer.id, "service-case", f.caseID, capability);
      },
    });
  const subject = async (fixture: typeof a, kind: "company" | "individual", amount: number) => {
    const { caseID } = fixture.f;
    const payment = await fixture.pay(amount);
    const clientID = Number(
      (
        await db.query(
          `INSERT INTO crm_clients
    (reference,kind,display_name,language,team_id,owner_id,status,revision)
    VALUES($1,$2,'Fictional','zh',$3,$4,'active',1) RETURNING id`,
          [randomUUID(), kind, team.id, actor.id],
        )
      ).rows[0].id,
    );
    await db.query(
      `INSERT INTO crm_inquiry_links(client_id,inquiry_id,active,revision,linked_by_id,linked_at,reason)
     SELECT $1,inquiry_id,true,1,$2,now(),'test' FROM service_cases WHERE id=$3`,
      [clientID, boss.id, caseID],
    );
    const row = (
      await db.query(
        "SELECT command->>'payerRef' AS ref FROM finance_payments WHERE id=$1 AND case_id=$2",
        [payment.objectID, caseID],
      )
    ).rows[0];
    return { caseID, clientID, payerRef: String(row.ref) };
  };
  const first = await subject(a, "company", 100);
  const second = await subject(await another("Fictional company B"), "company", 200);
  const personal = await subject(await another("Fictional individual"), "individual", 300);
  const grant = async (
    id: number | string,
    kind: Capability,
    target = first,
    financeGrantID: number | null = null,
  ): Promise<Action> => {
    const result = await db.query(
      `INSERT INTO operating_access.grants(staff_id,team_id,case_id,client_id,payer_ref,action,finance_grant_id)
   VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
      [id, team.id, target.caseID, target.clientID, target.payerRef, kind, financeGrantID],
    );
    return { kind, ...target, version: Number(result.rows[0].id) };
  };
  const revoke = (action: Action) =>
    db.query("INSERT INTO operating_access.revocations(grant_id) VALUES($1)", [action.version]);
  const summary = await grant(boss.id, "summary");
  let queries = 0;
  const total = (who: Context, action: Action) =>
    withOperatingScope(who, action, async (tx, scope) => {
      queries++;
      assert.ok(Object.isFrozen(scope));
      const { rows } =
        await tx.query(sql`SELECT count(*)::int AS n,sum((command->>'amountMinor')::numeric)::text AS total
     FROM finance_payments WHERE team_id=${scope.teamID} AND case_id=${scope.caseID}
     AND command->>'payerRef'=${scope.payerRef} AND command->>'action'='register-payment'`);
      return rows[0];
    });
  assert.deepEqual(await total(ctx, summary), { n: 1, total: "100" });
  for (const target of [
    second,
    personal,
    { ...first, clientID: personal.clientID },
    { ...first, payerRef: personal.payerRef },
    { ...first, caseID: 2147483647 },
  ]) {
    await assert.rejects(total(ctx, { ...summary, ...target }), {
      status: 404,
      message: "经营范围不可用",
    });
  }
  assert.equal(queries, 1);
  const use = (who: Context, action: Action) =>
    withOperatingScope(who, action, async (_tx, scope) => scope.actorID);
  for (const kind of ["detail", "export", "correct-attribution"] as const)
    await assert.rejects(use(ctx, { ...summary, kind }), { status: 404 });
  for (const kind of ["detail", "export", "correct-attribution", "record-expense"] as const)
    assert.equal(await use(ctx, await grant(boss.id, kind)), boss.id);
  await assert.rejects(
    use(ctx, await grant(boss.id, "summary", { ...first, clientID: personal.clientID })),
    { status: 404 },
  );
  console.log(
    "PASS selfPayScope same contact, two companies and private payer, scope before count and sum",
  );
  const self = await grant(actor.id, "record-time");
  await assert.rejects(use(ctx, self), { status: 404 });
  assert.equal(await use({ p, user: actor }, self), actor.id);
  await assert.rejects(use({ p, user: actor }, { ...self, staffID: boss.id } as Action), {
    status: 400,
  });
  for (const kind of ["record-expense", "summary", "export"] as const)
    await assert.rejects(use({ p, user: actor }, await grant(actor.id, kind)), { status: 403 });
  await assert.rejects(use({ p, user: principal as unknown as Context["user"] }, summary), {
    status: 401,
  });
  await assert.rejects(use({ p, user: { ...boss } }, summary), { status: 401 });
  await db.query("UPDATE crm_clients SET owner_id=$1 WHERE id=$2", [boss.id, first.clientID]);
  try {
    await assert.rejects(use({ p, user: actor }, self), { status: 404 });
  } finally {
    await db.query("UPDATE crm_clients SET owner_id=$1 WHERE id=$2", [actor.id, first.clientID]);
  }
  await assert.rejects(use({ p, user: actor, readOnly: true }, self), { status: 403 });
  const provider = (await db.query("SELECT id FROM providers ORDER BY id LIMIT 1")).rows[0].id;
  const external = await p.create({
    collection: "staff",
    user: a.f.admin,
    data: {
      name: "Fictional supplier",
      email: randomUUID() + "@example.invalid",
      password: x.f.password,
      role: "admin",
      team: team.id,
      active: true,
    },
  });
  const outsider = await x.f.refresh(external);
  const person = randomUUID();
  const roster = randomUUID();
  await financeStorage(p, false, async ({ query }) => {
    await query(sql`INSERT INTO finance_roster(staff_id,person_id,roster_ref,team_id,authority,provider_id)
      VALUES(${external.id},${person},${roster},${team.id},true,${provider})`);
    await query(sql`INSERT INTO finance_staff_bindings(staff_id,person_id,roster_ref,bound_by_id)
      VALUES(${external.id},${person},${roster},${boss.id})`);
  });
  await assert.rejects(use({ p, user: outsider }, await grant(external.id, "summary")), {
    status: 404,
  });
  const { withOperatingTx, appendOperating } = await import("../../src/server/operating/store");
  const { previewOperatingUpgrade } = await import("../../src/server/operating/upgrade");
  await assert.rejects(
    withOperatingTx(ctx, async () => true),
    { status: 403 },
  );
  await assert.rejects(previewOperatingUpgrade(ctx, 1), { status: 403 });
  await assert.rejects(
    withOperatingScope({ p, user: actor }, self, async (tx) =>
      appendOperating(tx, {} as Parameters<typeof appendOperating>[1]),
    ),
    { status: 403 },
  );
  console.log(
    "PASS CRM reassignment, supplier staff, read-only mode and storage rehearsal isolation",
  );
  const write = await grant(boss.id, "record-expense");
  await withOperatingScope(ctx, write, async () => {
    await db.query("BEGIN");
    try {
      await db.query("SET LOCAL lock_timeout='300ms'");
      await assert.rejects(revoke(write), { code: "55P03" });
    } finally {
      await db.query("ROLLBACK");
    }
  });
  // Reverse the order. The writer must see the revocation committed
  // while it waited for the grant, before its callback gets control.
  await db.query("BEGIN");
  await revoke(write);
  let writes = 0;
  const pending = withOperatingScope(ctx, write, async () => {
    writes++;
  }).then(
    () => null,
    (error: unknown) => error,
  );
  let waiting = false;
  try {
    const until = Date.now() + 10000;
    while (!waiting && Date.now() < until && !writes) {
      const blocked = await db.query(`SELECT EXISTS(SELECT FROM pg_stat_activity
        WHERE datname=current_database() AND pg_backend_pid()=ANY(pg_blocking_pids(pid))) AS waiting`);
      waiting = blocked.rows[0].waiting;
      if (!waiting) await new Promise((resolve) => setTimeout(resolve, 25));
    }
  } finally {
    await db.query("COMMIT");
  }
  const denied = await pending;
  assert.ok(waiting);
  assert.ok(denied instanceof Error && "status" in denied && denied.status === 404);
  assert.equal(writes, 0);
  console.log("PASS writer locks permission and committed revocation prevents the next write");
  const financeCtx = { p, user: independent };
  const financeGrant = async (kind: "reconcile" | "export") => {
    const result = await db.query(
      `SELECT g.id FROM finance_grants g JOIN finance_staff_bindings b ON b.id=g.binding_id
      WHERE b.staff_id=$1 AND g.case_id=$2 AND g.command->>'capability'='reconcile'
      AND NOT EXISTS(SELECT FROM finance_grants r WHERE r.revokes=g.id)`,
      [independent.id, first.caseID],
    );
    assert.equal(result.rowCount, 1);
    return grant(independent.id, kind, first, result.rows[0].id);
  };
  const missing = await grant(independent.id, "reconcile");
  const unboundExport = await grant(independent.id, "export");
  await assert.rejects(use(financeCtx, missing), { status: 403 });
  const withdraw = await a.grant(Number(independent.id), "reconcile", 3);
  await assert.rejects(use(financeCtx, missing), { status: 403 });
  await assert.rejects(use(financeCtx, unboundExport), { status: 403 });
  const finance = await financeGrant("reconcile");
  const download = await financeGrant("export");
  assert.equal(await use(financeCtx, finance), independent.id);
  assert.equal(await use(financeCtx, download), independent.id);
  await withdraw();
  await assert.rejects(use(financeCtx, finance), { status: 403 });
  await assert.rejects(use(financeCtx, download), { status: 403 });
  const withdrawAgain = await a.grant(Number(independent.id), "reconcile", 5);
  for (const previous of [finance, download]) {
    await assert.rejects(use(financeCtx, previous), { status: 403 });
  }
  for (const kind of ["reconcile", "export"] as const) {
    assert.equal(await use(financeCtx, await financeGrant(kind)), independent.id);
  }
  await withdrawAgain();
  console.log("PASS reissuing finance authority does not restore an old operating request");
  const authorPerson = (
    await db.query("SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1", [
      independent.id,
    ])
  ).rows[0].person_id;
  const { user: alias } = await a.f.make(authorPerson);
  const requestID = randomUUID();
  await db.query(
    `INSERT INTO operating_access.review_sources(request_id,case_id,client_id,payer_ref,team_id,author_id,subject_id)
  VALUES($1,$2,$3,$4,$5,$6,$7)`,
    [requestID, first.caseID, first.clientID, first.payerRef, team.id, independent.id, actor.id],
  );
  const workerPerson = (
    await db.query("SELECT person_id FROM finance_staff_bindings WHERE staff_id=$1", [actor.id])
  ).rows[0].person_id;
  const { user: workerAlias } = await a.f.make(workerPerson);
  for (const user of [independent, alias, workerAlias]) {
    const approval = { ...(await grant(user.id, "approve")), requestID };
    await assert.rejects(use({ p, user }, approval), { status: 403 });
  }
  const approval = { ...(await grant(boss.id, "approve")), requestID };
  assert.equal(await use(ctx, approval), boss.id);
  await assert.rejects(use(ctx, { ...approval, requestID: randomUUID() }), {
    status: 404,
  });
  console.log(
    "PASS own time, independent approval by person, finance grant withdrawal and native staff only",
  );
  const exporting = await grant(boss.id, "export");
  let called = false;
  await assert.rejects(
    withOperatingScope(ctx, exporting, async () => {
      called = true;
      await revoke(exporting);
      return "must never reach caller";
    }),
    { status: 404 },
  );
  assert.ok(called);
  await assert.rejects(use(ctx, exporting), { status: 404 });
  const newer = await grant(boss.id, "export");
  assert.equal(await use(ctx, newer), boss.id);
  await assert.rejects(use(ctx, exporting), { status: 404 });
  await assert.rejects(db.query("DELETE FROM operating_access.revocations"), { code: "42501" });
  await assert.rejects(db.query("UPDATE operating_access.grants SET action='detail'"), {
    code: "42501",
  });
  await db.query("ALTER TABLE operating_access.grants DISABLE TRIGGER immutable");
  try {
    await assert.rejects(use(ctx, summary), { status: 503 });
  } finally {
    await db.query("ALTER TABLE operating_access.grants ENABLE TRIGGER immutable");
  }
  await revoke(summary);
  await assert.rejects(total(ctx, summary), { status: 404 });
  assert.equal(queries, 1);
  console.log("PASS revocation during export, previous versions and requests denied after regrant");
}
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    await selfPayScope(p, db);
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);
