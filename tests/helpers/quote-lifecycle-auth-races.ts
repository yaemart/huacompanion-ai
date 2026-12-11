import assert from "node:assert/strict";
import { createLocalReq, logoutOperation, type Payload } from "payload";
import type pg from "pg";
import { authenticateCrm } from "../../src/server/crm/access";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { QuoteV3CommitUnknown } from "../../src/server/business/quote-v3-transaction";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { observeLifecycleRace } from "./quote-lifecycle-race-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteLifecycleAuthRaces(p: Payload, db: pg.Client) {
  const business = async () =>
    (await databaseFingerprints(db)).filter((row) => /^service_|^workflow_/.test(row.table));
  for (const sendFirst of [false, true]) {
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
    const body = await x.send(actor);
    const before = await business();
    const send = () => quoteV3Action(p, actor, body);
    const logout = () => logoutOperation({ collection: p.collections.staff, req: logoutReq });
    const hooks = p.collections.staff.config.hooks.afterLogout;
    assert.ok(hooks?.length);
    const index = hooks.findIndex((hook) => hook.name === "customerAccessStaffLogout");
    assert.ok(index >= 0, "observe the real native logout authority hook");
    const hook = hooks[index];
    const update = p.db.updateOne.bind(p.db);
    let held = false;
    const outcomes = await observeLifecycleRace(
      p,
      726272,
      (stop) => {
        if (sendFirst)
          p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
            const value = await update(args);
            if (!held && args.collection === "service-quotes") {
              held = true;
              await stop(args.req!);
            }
            return value;
          }) as typeof update;
        else
          hooks[index] = async (args) => {
            await hook(args);
            await stop(args.req);
          };
        return () => {
          p.db.updateOne = update;
          hooks[index] = hook;
        };
      },
      sendFirst ? send : logout,
      sendFirst ? logout : send,
    );
    const exited = outcomes[sendFirst ? 1 : 0],
      sender = outcomes[sendFirst ? 0 : 1];
    if ("error" in exited) throw exited.error;
    if (sendFirst) {
      if ("error" in sender) assert.ok(sender.error instanceof QuoteV3CommitUnknown);
      assert.equal((await x.row())!.status, "sent");
      const after = await business();
      await assert.rejects(() => quoteV3Action(p, actor, body), { status: 401 });
      assert.deepEqual(await business(), after);
      const refreshed = await x.f.refresh(x.f.operator);
      const receipt = (
        await db.query(
          "SELECT record->'result' result FROM service_quote_v3_receipts WHERE operation_key=$1",
          [body.operationKey],
        )
      ).rows;
      assert.equal(receipt.length, 1);
      assert.deepEqual(await quoteV3Action(p, refreshed, body), {
        ...receipt[0].result,
        duplicate: true,
      });
      assert.deepEqual(await business(), after);
    } else {
      assert.ok("error" in sender);
      assert.equal((sender.error as { status: number }).status, 401);
      assert.equal((await x.row())!.status, "draft");
      assert.deepEqual(await business(), before);
    }
    assert.equal(
      (await p.findByID({ collection: "service-cases", id: x.saved.case, depth: 0 })).revision,
      body.expectedCaseRevision + (sendFirst ? 1 : 0),
    );
  }
  console.log(
    "PASS B09 actual272 native logout both orders: logout-first401 zero business writes; send-first durable result (unknown if acknowledgement loses authority), fresh native original-key recovery",
  );
}
