import assert from "node:assert/strict";
import { createLocalReq, logoutOperation, type Payload } from "payload";
import type pg from "pg";
import { authenticateCrm } from "../../src/server/crm/access";
import { readQuoteV3Private } from "../../src/server/business/quote-v3-projection";
import { businessTransaction } from "../../src/server/business/service";
import { privateCostFixture } from "./quote-private-projection-checks";
import { observeLifecycleRace } from "./quote-lifecycle-race-fixture";
import { observePrivateReads } from "./quote-private-read-observer";
import { databaseFingerprints } from "./database-fingerprints";

export async function quotePrivateProjectionRaces(p: Payload, db: pg.Client) {
  for (const kind of ["role", "logout"] as const) {
    for (const readerFirst of [false, true]) {
      const x = await privateCostFixture(p);
      await businessTransaction(p, async (req) => {
        await p.update({
          collection: "staff",
          id: x.f.manager.id,
          user: x.f.admin,
          req,
          data: { additionalRoles: ["operations"] },
        });
        await p.update({
          collection: "inquiries",
          id: x.f.own.inquiry.id,
          user: x.f.admin,
          req,
          data: { owner: x.f.manager.id },
        });
      });
      const login = await p.login({
        collection: "staff",
        data: { email: x.f.manager.email, password: x.f.password },
      });
      const headers = new Headers({ authorization: `JWT ${login.token}` });
      const actor = await authenticateCrm(p, headers);
      const native = (await p.auth({ headers })).user;
      assert.ok(native);
      const logoutReq = await createLocalReq({ user: native }, p);
      const query = await x.query();
      const read = () => readQuoteV3Private(p, actor, query);
      const revoke = () =>
        kind === "role"
          ? businessTransaction(p, (req) =>
              p.update({
                collection: "staff",
                id: x.f.manager.id,
                user: x.f.admin,
                req,
                data: { role: "operations", additionalRoles: [] },
              }),
            )
          : logoutOperation({ collection: p.collections.staff, req: logoutReq });
      const hooks = p.collections.staff.config.hooks.afterLogout!;
      const index = hooks.findIndex((h) => h.name === "customerAccessStaffLogout");
      assert.ok(index >= 0);
      const hook = hooks[index],
        find = p.db.find.bind(p.db),
        update = p.update.bind(p);
      let held = false;
      const outcomes = await observeLifecycleRace(
        p,
        kind === "role" ? 726281 : 726272,
        (stop) => {
          if (readerFirst)
            p.db.find = (async (args: Parameters<typeof find>[0]) => {
              const value = await find(args);
              if (
                !held &&
                args.collection === "service-quote-cost-snapshots" &&
                args.req?.transactionID
              ) {
                held = true;
                await stop(args.req);
              }
              return value;
            }) as typeof find;
          else if (kind === "role")
            p.update = (async (args: Parameters<typeof update>[0]) => {
              const value = await update(args);
              if (!held && args.collection === "staff" && args.req?.transactionID) {
                held = true;
                await stop(args.req);
              }
              return value;
            }) as typeof update;
          else
            hooks[index] = async (args) => {
              await hook(args);
              await stop(args.req);
            };
          return () => {
            p.db.find = find;
            p.update = update;
            hooks[index] = hook;
          };
        },
        readerFirst ? read : revoke,
        readerFirst ? revoke : read,
      );
      const reading = outcomes[readerFirst ? 0 : 1],
        writing = outcomes[readerFirst ? 1 : 0];
      if ("error" in writing) throw writing.error;
      if (readerFirst) {
        if ("error" in reading) throw reading.error;
        assert.ok(reading.value && typeof reading.value === "object" && "costs" in reading.value);
      } else {
        assert.ok("error" in reading);
        const status = Reflect.get(reading.error as object, "status");
        assert.ok(kind === "role" ? status === 401 || status === 403 : status === 401);
      }
      const before = await databaseFingerprints(db);
      const watch = observePrivateReads(p);
      try {
        await assert.rejects(read, (error: unknown) => {
          const status = Reflect.get(error as object, "status");
          assert.ok(kind === "role" ? status === 401 || status === 403 : status === 401);
          return true;
        });
        assert.equal(watch.queries, 0, "post-revocation denial precedes private SQL");
      } finally {
        watch.restore();
      }
      assert.deepEqual(await databaseFingerprints(db), before);
    }
    console.log(
      "PASS B10b actual PG manager " +
        kind +
        " revocation both orders: reader-first succeeds, writer-first denies, later reads zero private queries/writes",
    );
  }
}
