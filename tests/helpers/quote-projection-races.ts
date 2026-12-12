import assert from "node:assert/strict";
import { createLocalReq, logoutOperation, type Payload } from "payload";
import type pg from "pg";
import { authenticateCrm } from "../../src/server/crm/access";
import { businessRead, businessTransaction } from "../../src/server/business/service";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { observeLifecycleRace } from "./quote-lifecycle-race-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteProjectionRaces(p: Payload, db: pg.Client) {
  for (const kind of ["owner", "logout"] as const) {
    for (const readerFirst of [false, true]) {
      const x = await quoteLifecycleFixture(p, false);
      const login = await p.login({
        collection: "staff",
        data: { email: x.f.operator.email, password: x.f.password },
      });
      const headers = new Headers({ authorization: `JWT ${login.token}` });
      const actor = await authenticateCrm(p, headers);
      const native = (await p.auth({ headers })).user;
      assert.ok(native);
      const logoutReq = await createLocalReq({ user: native }, p);
      const read = () => businessRead(p, actor, x.saved.case);
      const revoke = () =>
        kind === "owner"
          ? businessTransaction(p, async (req) => {
              await p.update({
                collection: "inquiries",
                id: x.f.own.inquiry.id,
                user: x.f.admin,
                req,
                data: { owner: x.f.other.id },
              });
            })
          : logoutOperation({ collection: p.collections.staff, req: logoutReq });
      const hooks = p.collections.staff.config.hooks.afterLogout!;
      const index = hooks.findIndex((hook) => hook.name === "customerAccessStaffLogout");
      assert.ok(index >= 0);
      const hook = hooks[index];
      const find = p.db.find.bind(p.db),
        update = p.update.bind(p);
      let held = false;
      const outcomes = await observeLifecycleRace(
        p,
        kind === "owner" ? 726281 : 726272,
        (stop) => {
          if (readerFirst)
            p.db.find = (async (args: Parameters<typeof find>[0]) => {
              const result = await find(args);
              if (!held && args.collection === "service-quotes" && args.req?.transactionID) {
                held = true;
                await stop(args.req);
              }
              return result;
            }) as typeof find;
          else if (kind === "owner")
            p.update = (async (args: Parameters<typeof update>[0]) => {
              const result = await update(args);
              if (!held && args.collection === "inquiries" && args.req?.transactionID) {
                held = true;
                await stop(args.req);
              }
              return result;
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
        assert.ok(reading.value && typeof reading.value === "object" && "quotes" in reading.value);
      } else {
        assert.ok("error" in reading);
        assert.equal((reading.error as { status: number }).status, kind === "owner" ? 404 : 401);
      }
      const before = await databaseFingerprints(db);
      await assert.rejects(read, { status: kind === "owner" ? 404 : 401 });
      assert.deepEqual(await databaseFingerprints(db), before);
    }
    console.log(
      "PASS B10 actual PG " +
        kind +
        " revocation both orders: reader-first completes, writer-first denies; post-revocation reads zero writes",
    );
  }
}
