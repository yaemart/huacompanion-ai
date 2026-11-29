import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createLocalReq, logoutOperation, refreshOperation, type Payload } from "payload";

export async function testStaffSessionRace(
  p: Payload,
  operations: readonly ("login" | "refresh")[] = ["login", "refresh"],
): Promise<void> {
  for (const operation of operations) {
    const password = randomUUID();
    const staff = await p.create({
      collection: "staff",
      context: { allowLocalStaffSetup: true },
      data: {
        email: `${randomUUID()}@example.invalid`,
        name: "Fictional race",
        password,
        role: "operations",
        active: true,
      },
    });
    const first = await p.login({ collection: "staff", data: { email: staff.email, password } });
    const headers = new Headers({ authorization: `JWT ${first.token}` });
    const user = (await p.auth({ headers })).user;
    assert.ok(user);
    const req = await createLocalReq({ user }, p);
    Object.defineProperty(req, "url", { value: "http://127.0.0.1:3201/api/staff/refresh-token" });
    let reached!: () => void;
    let release!: () => void;
    const read = new Promise<void>((resolve) => {
      reached = resolve;
    });
    const resume = new Promise<void>((resolve) => {
      release = resolve;
    });
    const find = p.db.findOne.bind(p.db);
    let paused = false;
    p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
      const result = await find(args);
      if (args.collection === "staff" && args.req === req && !paused && result?.id === staff.id) {
        paused = true;
        reached();
        await resume;
      }
      return result;
    }) as typeof p.db.findOne;
    let finished: Promise<unknown> | undefined;
    try {
      const pending =
        operation === "login"
          ? p.login({ collection: "staff", data: { email: staff.email, password }, req })
          : refreshOperation({ collection: p.collections.staff, req });
      const settled = pending.then(
        (result) => ({ result }),
        (error: unknown) => ({ error }),
      );
      finished = settled;
      await Promise.race([
        read,
        new Promise((_, reject) => {
          const timer = setTimeout(() => reject(Error("native snapshot not reached")), 10000);
          timer.unref();
        }),
      ]);
      await logoutOperation({
        collection: p.collections.staff,
        req: await createLocalReq({ user }, p),
      });
      assert.equal((await p.auth({ headers })).user, null);
      release();
      const outcome = await settled;
      assert.equal(
        (await p.auth({ headers })).user,
        null,
        `${operation} must never restore a session removed by completed native logout`,
      );
      if (operation === "login") {
        assert.ok("result" in outcome && outcome.result && "token" in outcome.result);
        const headers = new Headers({ authorization: `JWT ${outcome.result.token}` });
        assert.equal((await p.auth({ headers })).user?.id, staff.id);
      } else {
        assert.ok("error" in outcome && outcome.error && typeof outcome.error === "object");
        assert.equal("status" in outcome.error ? outcome.error.status : undefined, 401);
      }
      console.log(`PASS native ${operation}/logout stale snapshot race`);
    } finally {
      release();
      await finished;
      p.db.findOne = find;
    }
  }
}
