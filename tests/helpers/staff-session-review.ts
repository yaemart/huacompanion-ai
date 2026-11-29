import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createLocalReq, logoutOperation, type Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { incrementLoginAttempts } from "../../node_modules/payload/dist/auth/strategies/local/incrementLoginAttempts.js";
import { guardNativeStaffSessions } from "../../src/cms/customer/staff-session-guard";

export async function testStaffSessionReview(p: Payload): Promise<void> {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const failures: unknown[] = [];
  const fixture = async () => {
    const password = randomUUID();
    const staff = await p.create({
      collection: "staff",
      context: { allowLocalStaffSetup: true },
      data: {
        email: `${randomUUID()}@example.invalid`,
        name: "Fictional review",
        password,
        role: "operations",
        active: true,
      },
    });
    return { staff, password };
  };
  const check = async (name: string, fn: () => Promise<void>) => {
    try {
      await fn();
      console.log(`PASS native review: ${name}`);
    } catch (error) {
      console.log(`FAIL native review: ${name}`);
      failures.push(error);
    }
  };
  const wait = async (fn: () => Promise<boolean>) => {
    const deadline = Date.now() + 5000;
    while (!(await fn())) {
      assert.ok(Date.now() < deadline, "expected actual PostgreSQL blocker");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
  };
  const blocked = async (lock?: number) =>
    Boolean(
      (
        await pool.query(
          lock
            ? "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=$1 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())"
            : "SELECT 1 FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query ILIKE '%staff%'",
          lock ? [lock] : [],
        )
      ).rowCount,
    );

  await check("post-login exception releases transaction", async () => {
    const { staff, password } = await fixture();
    const baseline = new Set(Object.keys(p.db.sessions ?? {}));
    const hooks = p.collections.staff.config.hooks.afterLogin;
    p.collections.staff.config.hooks.afterLogin = [
      ...hooks,
      () => {
        throw Error("fixture after-login error");
      },
    ];
    let error: unknown;
    try {
      await p.login({ collection: "staff", data: { email: staff.email, password } });
    } catch (caught) {
      error = caught;
    } finally {
      p.collections.staff.config.hooks.afterLogin = hooks;
    }
    const leaked = Object.keys(p.db.sessions ?? {}).filter((id) => !baseline.has(id));
    // Always release a broken implementation's transaction so the test can report later cases.
    for (const id of leaked) await p.db.rollbackTransaction(id);
    assert.deepEqual(leaked, [], "failed native login must not leave an open transaction");
    assert.equal((error as Error)?.message, "fixture after-login error");
  });
  await check("legacy nullable active is preserved", async () => {
    const { staff, password } = await fixture();
    await pool.query("UPDATE staff SET active=NULL WHERE id=$1", [staff.id]);
    const result = await p.login({ collection: "staff", data: { email: staff.email, password } });
    assert.equal(
      (await p.auth({ headers: new Headers({ authorization: `JWT ${result.token}` }) })).user?.id,
      staff.id,
    );
  });
  await check("failed-attempt cleanup preserves a concurrent successful login", async () => {
    const { staff, password } = await fixture();
    await p.login({ collection: "staff", data: { email: staff.email, password } });
    await pool.query(
      "UPDATE staff_sessions SET created_at=now()-interval '1 minute' WHERE _parent_id=$1",
      [staff.id],
    );
    await pool.query("UPDATE staff SET login_attempts=4,lock_until=NULL WHERE id=$1", [staff.id]);
    const loginReq = await createLocalReq({}, p);
    const cleanupReq = await createLocalReq({}, p);
    await guardNativeStaffSessions({ operation: "login", req: cleanupReq } as Parameters<
      typeof guardNativeStaffSessions
    >[0]);
    let releaseLogin!: () => void, releaseCleanup!: () => void;
    const continueLogin = new Promise<void>((resolve) => {
      releaseLogin = resolve;
    });
    const continueCleanup = new Promise<void>((resolve) => {
      releaseCleanup = resolve;
    });
    const original = p.db.findOne.bind(p.db);
    let loginPaused = false;
    let cleanupPaused = false;
    let cleanupSnapshotCount = -1;
    p.db.findOne = (async (args: Parameters<typeof original>[0]) => {
      const result = await original(args);
      if (
        !loginPaused &&
        args.collection === "staff" &&
        args.req === loginReq &&
        args.select?.loginAttempts &&
        args.where?.id
      ) {
        loginPaused = true;
        await continueLogin;
      }
      if (
        !cleanupPaused &&
        args.collection === "staff" &&
        !args.req &&
        args.select?.sessions &&
        args.where?.id
      ) {
        cleanupPaused = true;
        cleanupSnapshotCount = (result as { sessions?: unknown[] } | null)?.sessions?.length ?? -1;
        await continueCleanup;
      }
      return result;
    }) as typeof p.db.findOne;
    const stale = { ...staff, loginAttempts: 3, collection: "staff" as const };
    let loginPromise: ReturnType<typeof p.login> | undefined;
    let cleanupPromise: Promise<void> | undefined;
    let headers: Headers | undefined;
    try {
      loginPromise = p.login({
        collection: "staff",
        data: { email: staff.email, password },
        req: loginReq,
      });
      await wait(async () => loginPaused);
      cleanupPromise = incrementLoginAttempts({
        collection: p.collections.staff.config,
        payload: cleanupReq.payload,
        user: stale,
      });
      await wait(async () => cleanupPaused);
      releaseLogin();
      const login = await loginPromise;
      headers = new Headers({ authorization: `JWT ${login.token}` });
      assert.equal((await p.auth({ headers })).user?.id, staff.id);
      const sessionCountBeforeCleanup = Number(
        (await pool.query("SELECT count(*) FROM staff_sessions WHERE _parent_id=$1", [staff.id]))
          .rows[0].count,
      );
      assert.equal(
        sessionCountBeforeCleanup,
        2,
        "the concurrent successful login must have committed before cleanup resumes",
      );
    } finally {
      releaseLogin();
      releaseCleanup();
      await loginPromise?.catch(() => undefined);
      try {
        await cleanupPromise;
      } finally {
        p.db.findOne = original;
      }
    }
    const sessionCountAfterCleanup = Number(
      (await pool.query("SELECT count(*) FROM staff_sessions WHERE _parent_id=$1", [staff.id]))
        .rows[0].count,
    );
    assert.equal(
      cleanupSnapshotCount,
      1,
      "cleanup snapshot must retain its pre-existing old session",
    );
    assert.equal(
      sessionCountAfterCleanup,
      2,
      "cleanup must not delete a session created after its stale snapshot",
    );
    assert.ok(headers);
    assert.equal(
      (await p.auth({ headers })).user?.id,
      staff.id,
      "failed-attempt cleanup must preserve a successful login committed after its stale snapshot",
    );
  });
  await check("failed-attempt cleanup cannot restore completed logout", async () => {
    const { staff, password } = await fixture();
    const first = await p.login({ collection: "staff", data: { email: staff.email, password } });
    await pool.query(
      "UPDATE staff_sessions SET created_at=now()-interval '1 minute' WHERE _parent_id=$1",
      [staff.id],
    );
    const headers = new Headers({ authorization: `JWT ${first.token}` });
    const user = (await p.auth({ headers })).user;
    assert.ok(user);
    const req = await createLocalReq({}, p);
    await guardNativeStaffSessions({ operation: "login", req } as Parameters<
      typeof guardNativeStaffSessions
    >[0]);
    await pool.query("UPDATE staff SET login_attempts=4,lock_until=NULL WHERE id=$1", [staff.id]);
    const snapshot = await p.db.findOne({
      collection: "staff",
      where: { id: { equals: staff.id } },
    });
    assert.ok(snapshot);
    const stale = {
      ...staff,
      ...snapshot,
      id: staff.id,
      collection: "staff" as const,
      loginAttempts: 3,
    };
    let reached!: () => void, release!: () => void;
    const read = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    const original = p.db.findOne.bind(p.db);
    p.db.findOne = (async (args: Parameters<typeof original>[0]) => {
      const result = await original(args);
      if (args.collection === "staff" && !args.req && args.select?.sessions) {
        reached();
        await resume;
      }
      return result;
    }) as typeof p.db.findOne;
    const pending = incrementLoginAttempts({
      collection: p.collections.staff.config,
      payload: req.payload,
      user: stale,
    });
    try {
      await Promise.race([
        read,
        pending.then(() => {
          throw Error("cleanup snapshot not reached");
        }),
      ]);
      await logoutOperation({
        collection: p.collections.staff,
        req: await createLocalReq({ user }, p),
      });
    } finally {
      release();
      await pending;
      p.db.findOne = original;
    }
    assert.equal(
      (await p.auth({ headers })).user,
      null,
      "failed-attempt cleanup must not restore a completed logout",
    );
    assert.equal(
      Number(
        (await pool.query("SELECT login_attempts FROM staff WHERE id=$1", [staff.id])).rows[0]
          .login_attempts,
      ),
      5,
    );
  });

  await check("password writer waits for final credential read", async () => {
    const { staff, password } = await fixture();
    const req = await createLocalReq({}, p);
    const original = p.db.findOne.bind(p.db);
    let reached!: () => void, release!: () => void;
    const read = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    let paused = false;
    p.db.findOne = (async (args: Parameters<typeof original>[0]) => {
      const result = await original(args);
      if (
        !paused &&
        args.collection === "staff" &&
        args.req === req &&
        !args.select &&
        args.where?.id
      ) {
        paused = true;
        reached();
        await resume;
      }
      return result;
    }) as typeof p.db.findOne;
    const login = p.login({ collection: "staff", data: { email: staff.email, password }, req });
    let changed: Promise<unknown> | undefined;
    let raced = false;
    try {
      await Promise.race([
        read,
        login.then(() => {
          throw Error("credential read not reached");
        }),
      ]);
      changed = p.update({ collection: "staff", id: staff.id, data: { password: randomUUID() } });
      await Promise.race([
        changed.then(() => {
          raced = true;
        }),
        wait(() => blocked()),
      ]);
      assert.equal(
        raced,
        false,
        "password change must not commit between credential check and session write",
      );
    } finally {
      release();
      await login;
      await changed;
      p.db.findOne = original;
    }
  });
  await check("native reset serializes with an in-flight login", async () => {
    const { staff, password } = await fixture();
    const resetToken = randomUUID();
    await pool.query(
      "UPDATE staff SET reset_password_token=$1,reset_password_expiration=now()+interval '1 hour' WHERE id=$2",
      [resetToken, staff.id],
    );
    const loginReq = await createLocalReq({}, p);
    const resetReq = await createLocalReq({}, p);
    let releaseLogin!: () => void, releaseReset!: () => void;
    const continueLogin = new Promise<void>((resolve) => {
      releaseLogin = resolve;
    });
    const continueReset = new Promise<void>((resolve) => {
      releaseReset = resolve;
    });
    const original = p.db.findOne.bind(p.db);
    let loginPaused = false;
    let resetPaused = false;
    p.db.findOne = (async (args: Parameters<typeof original>[0]) => {
      const result = await original(args);
      if (
        !loginPaused &&
        args.collection === "staff" &&
        args.req === loginReq &&
        !args.select &&
        args.where
      ) {
        loginPaused = true;
        await continueLogin;
      }
      if (
        !resetPaused &&
        args.collection === "staff" &&
        args.req === resetReq &&
        args.where?.resetPasswordToken
      ) {
        resetPaused = true;
        await continueReset;
      }
      return result;
    }) as typeof p.db.findOne;
    let loginOutcome:
      { result: Awaited<ReturnType<typeof p.login>> } | { error: unknown } | undefined;
    const login = p
      .login({
        collection: "staff",
        data: { email: staff.email, password },
        req: loginReq,
      })
      .then(
        (result) => {
          loginOutcome = { result };
        },
        (error: unknown) => {
          loginOutcome = { error };
        },
      );
    const resetOutcome = p.resetPassword({
      collection: "staff",
      overrideAccess: true,
      data: { token: resetToken, password: randomUUID() },
      req: resetReq,
    });
    const settledReset = resetOutcome.then(
      (result) => ({ result }),
      (error: unknown) => ({ error }),
    );
    try {
      await wait(async () => loginPaused);
      await wait(async () => resetPaused);
      releaseLogin();
      await wait(() => blocked(726272));
    } finally {
      releaseLogin();
      releaseReset();
      await settledReset;
      await login;
      p.db.findOne = original;
    }
    const reset = await settledReset;
    assert.ok("result" in reset && reset.result.token);
    assert.equal(
      (await p.auth({ headers: new Headers({ authorization: `JWT ${reset.result.token}` }) })).user
        ?.id,
      staff.id,
    );
    assert.ok(loginOutcome && "error" in loginOutcome);
    const loginError = loginOutcome.error;
    assert.ok(loginError && typeof loginError === "object");
    assert.equal(
      "status" in loginError ? loginError.status : undefined,
      401,
      "login that read the old credential before reset must be rejected after waiting for reset",
    );
    assert.equal(
      Number(
        (await pool.query("SELECT count(*) FROM staff_sessions WHERE _parent_id=$1", [staff.id]))
          .rows[0].count,
      ),
      1,
      "only the reset operation may create a session after it changes the password",
    );
  });
  await check("native reset acquires authority lock before snapshot", async () => {
    const { staff } = await fixture();
    const token = randomUUID();
    await pool.query(
      "UPDATE staff SET reset_password_token=$1,reset_password_expiration=now()+interval '1 hour' WHERE id=$2",
      [token, staff.id],
    );
    const fence = await pool.connect();
    await fence.query("SELECT pg_advisory_lock(726272)");
    const req = await createLocalReq({}, p);
    const original = p.db.findOne.bind(p.db);
    let read = false;
    p.db.findOne = (async (args: Parameters<typeof original>[0]) => {
      if (args.collection === "staff" && args.req === req) read = true;
      return original(args);
    }) as typeof p.db.findOne;
    const pending = p.resetPassword({
      collection: "staff",
      overrideAccess: true,
      data: { token, password: randomUUID() },
      req,
    });
    const settled = pending.then(
      () => null,
      (error: unknown) => error,
    );
    try {
      await wait(async () => read || (await blocked(726272)));
      assert.equal(read, false);
    } finally {
      await fence.query("SELECT pg_advisory_unlock_all()");
      fence.release();
      await settled;
      p.db.findOne = original;
    }
    assert.equal(await settled, null);
  });
  assert.equal(failures.length, 0, failures.map((error) => String(error)).join("\n"));
}
