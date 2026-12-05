import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { catalogVersionRead as read } from "../../src/server/catalog/pricing-read";
import { transactionSession } from "../../src/server/db-types";
import { CrmError } from "../../src/lib/crm";
import { databaseFingerprints } from "./database-fingerprints";
import type { VersionReadFixture } from "./version-read-fixture";
export async function versionReadFaults(p: Payload, db: pg.Client, x: VersionReadFixture) {
  const actor = x.actors.get(x.manager.id)!;
  const q = { expectedActorID: actor.id, teamID: x.team.id, kind: "price" };
  const denied = async (target: Payload) => {
    const before = await databaseFingerprints(db);
    await assert.rejects(
      () => read(target, actor, q),
      (e: unknown) => {
        assert.equal((e as CrmError).status, 503);
        assert.equal((e as Error).message.includes("SECRET"), false);
        return true;
      },
    );
    assert.deepEqual(await databaseFingerprints(db), before);
  };
  type Page = Awaited<ReturnType<Payload["find"]>>;
  const mutations: Array<(r: Page) => Page> = [
    (r) => {
      const docs = r.docs.slice();
      delete docs[docs.length - 1];
      return { ...r, docs };
    },
    (r) => ({ ...r, docs: r.docs.slice(0, 1) }),
    (r) => ({ ...r, page: 2 }),
    (r) => ({ ...r, totalDocs: Number.MAX_SAFE_INTEGER + 1 }),
    (r) => ({ ...r, hasNextPage: false }),
    (r) => ({ ...r, docs: [r.docs[0], r.docs[0], ...r.docs.slice(2)] }),
    (r) => ({ ...r, docs: [...r.docs].reverse() }),
    (r) => ({ ...r, docs: [{ ...r.docs[0], team: x.foreign.id }, ...r.docs.slice(1)] }),
    (r) => ({ ...r, docs: [{ ...r.docs[0], scopeRevision: "bad" }, ...r.docs.slice(1)] }),
  ];
  for (const mutation of mutations) {
    const target = new Proxy(p, {
      get(t, key) {
        if (key !== "find") return Reflect.get(t, key);
        return async (args: Parameters<Payload["find"]>[0]) => {
          const result = await p.find(args);
          return args.collection === "catalog-price-versions" ? mutation(result) : result;
        };
      },
    });
    await denied(target);
  }
  for (const fault of ["limit", "throw", "write"]) {
    let rejectedSQLCode: string | undefined;
    const target = new Proxy(p, {
      get(t, key) {
        if (key !== "find") return Reflect.get(t, key);
        return async (args: Parameters<Payload["find"]>[0]) => {
          if (args.collection !== "catalog-price-versions") return p.find(args);
          if (fault === "limit") return p.find({ ...args, limit: 3 });
          if (fault === "throw") throw new CrmError("COST_ONLY_SECRET", 403);
          try {
            await transactionSession(p, (await args.req!.transactionID)!).db.execute(
              `UPDATE catalog_price_versions SET revision=revision+1 WHERE id=${x.prices[5].id}`,
            );
          } catch (error) {
            const e = error as { code?: string; cause?: { code?: string } };
            rejectedSQLCode = e.code ?? e.cause?.code;
            throw error;
          }
          throw Error("SECRET attempted write was rejected");
        };
      },
    });
    await denied(target);
    if (fault === "write") assert.equal(rejectedSQLCode, "25006");
  }
  for (const fault of ["begin", "commit", "rollback"]) {
    const database = new Proxy(p.db, {
      get(t, key) {
        if (key === "beginTransaction" && fault === "begin")
          return async () => {
            throw Error("SECRET begin failed");
          };
        if (key === "commitTransaction")
          return async () => {
            throw Error("SECRET commit failed");
          };
        if (key === "rollbackTransaction" && fault === "rollback")
          return async (id: string | number) => {
            await p.db.rollbackTransaction(id);
            throw Error("SECRET rollback acknowledgement failed");
          };
        return Reflect.get(t, key);
      },
    });
    await denied(
      new Proxy(p, {
        get(t, key) {
          return key === "db" ? database : Reflect.get(t, key);
        },
      }),
    );
  }
  const id = x.prices[5].id;
  await db.query(
    'UPDATE catalog_price_versions SET revision=revision+1, definition=definition||\'{"privateCost":"SECRET"}\'::jsonb WHERE id=$1',
    [id],
  );
  await denied(p);
  await db.query(
    "UPDATE catalog_price_versions SET revision=revision+1, definition=definition-'privateCost' WHERE id=$1",
    [id],
  );
  assert.equal((await read(p, actor, q)).totalDocs, 101);
  console.log(
    "PASS actual dependency limit, malformed pages, real corrupt SQL row, private failures, native READ ONLY25006 and zero-write fingerprints",
  );
}
