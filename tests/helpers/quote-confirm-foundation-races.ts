import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteConfirmFixture, type VerifyReferencesUnderTest } from "./quote-confirm-fixture";
import { observeLifecycleRace } from "./quote-lifecycle-race-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { businessTransaction } from "../../src/server/business/service";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { catalogVersionCommand } from "../../src/server/catalog/pricing";

export async function quoteConfirmFoundationRaces(
  p: Payload,
  db: pg.Client,
  verify: VerifyReferencesUnderTest,
) {
  const business = async () =>
    (await databaseFingerprints(db)).filter((row) => /^service_|^workflow_/.test(row.table));
  for (const kind of ["view", "confirm", "logout", "disable", "rebind", "switch"] as const) {
    for (const readerFirst of [false, true]) {
      const f = await quoteConfirmFixture(p);
      const other =
        kind === "rebind"
          ? await p.create({
              collection: "customer-accounts",
              data: {
                email: `${randomUUID()}@example.invalid`,
                active: true,
                verifiedAt: new Date().toISOString(),
              },
            })
          : null;
      const source = kind === "view" ? f.view : f.confirm;
      const collection =
        kind === "view" || kind === "confirm"
          ? "customer-grant-sources"
          : kind === "disable"
            ? "customer-accounts"
            : kind === "switch"
              ? "customer-settings"
              : "customer-sessions";
      const before = await business();
      const read = () => verify(p, f.principal, f.body);
      const change = async () => {
        if (kind === "view" || kind === "confirm") {
          assert.ok(source);
          return businessTransaction(p, (req) =>
            p.update({
              collection: "customer-grant-sources",
              id: source.source.id,
              req,
              context: { customerAccessWriteToken },
              data: {
                revokedAt: new Date().toISOString(),
                revokedBy: f.x.f.admin.id,
                revocationReason: "Explicit concurrent source revocation",
              },
            }),
          );
        }
        if (kind === "switch")
          return p.updateGlobal({ slug: "customer-settings", data: { enabled: false } });
        if (kind === "disable")
          return p.update({
            collection: "customer-accounts",
            id: f.customer.account.id,
            data: { active: false },
          });
        return p.update({
          collection: "customer-sessions",
          id: f.customer.session.id,
          data:
            kind === "logout" ? { revokedAt: new Date().toISOString() } : { customer: other!.id },
        });
      };
      const find = p.db.findOne.bind(p.db),
        update = p.db.updateOne.bind(p.db),
        updateGlobal = p.db.updateGlobal.bind(p.db);
      let held = false;
      const outcomes = await observeLifecycleRace(
        p,
        726281,
        (stop) => {
          p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
            const value = await find(args);
            if (!held && readerFirst && args.collection === "service-quote-catalog-links") {
              held = true;
              await stop(args.req!);
            }
            return value;
          }) as typeof find;
          p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
            const value = await update(args);
            if (!held && !readerFirst && args.collection === collection) {
              held = true;
              await stop(args.req!);
            }
            return value;
          }) as typeof update;
          p.db.updateGlobal = (async (args: Parameters<typeof updateGlobal>[0]) => {
            const value = await updateGlobal(args);
            if (!held && !readerFirst && kind === "switch") {
              held = true;
              await stop(args.req!);
            }
            return value;
          }) as typeof updateGlobal;
          return () => {
            p.db.findOne = find;
            p.db.updateOne = update;
            p.db.updateGlobal = updateGlobal;
          };
        },
        readerFirst ? read : change,
        readerFirst ? change : read,
      );
      const writer = outcomes[readerFirst ? 1 : 0],
        reader = outcomes[readerFirst ? 0 : 1];
      if ("error" in writer) throw writer.error;
      const status = kind === "view" || kind === "confirm" ? 404 : 401;
      if (readerFirst) {
        if ("error" in reader) throw reader.error;
        assert.deepEqual(reader.value, { case: f.x.saved.case, quote: f.body.quote });
      } else {
        assert.ok("error" in reader);
        assert.equal((reader.error as { status: number }).status, status);
      }
      assert.equal((await f.row())!.status, "sent");
      assert.deepEqual(await business(), before);
      const stable = await databaseFingerprints(db);
      await assert.rejects(read, { status });
      assert.deepEqual(await databaseFingerprints(db), stable);
    }
    console.log(
      "PASS B11a actual PG281 " +
        kind +
        " both orders: original Cookie/current grants before send evidence, reader-first completes, writer-first denies, zero business writes",
    );
  }
  for (const kind of ["price", "capability"] as const) {
    for (const readerFirst of [false, true]) {
      const f = await quoteConfirmFixture(p);
      const before = await business();
      const read = () => verify(p, f.principal, f.body);
      const change = () =>
        kind === "price"
          ? catalogVersionCommand(p, f.x.manager, {
              expectedActorID: f.x.f.manager.id,
              teamID: f.x.f.team.id,
              command: {
                kind: "price",
                action: "retire",
                operationKey: randomUUID(),
                target: f.x.f.price.id,
                expectedRevision: f.x.f.price.revision,
                reason: "Explicit actual normal retirement",
              },
            })
          : providerCapabilityCommand(p, f.x.manager, {
              action: "pause",
              operationKey: randomUUID(),
              expectedActorID: f.x.f.manager.id,
              teamID: f.x.f.team.id,
              expectedRevision: f.x.f.capability.revision,
              id: f.x.f.capability.id,
              reason: "Explicit actual capability pause",
            });
      const find = p.db.findOne.bind(p.db),
        update = p.db.updateOne.bind(p.db);
      let held = false;
      const outcomes = await observeLifecycleRace(
        p,
        726271,
        (stop) => {
          p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
            const value = await find(args);
            if (!held && readerFirst && args.collection === "service-quote-catalog-links") {
              held = true;
              await stop(args.req!);
            }
            return value;
          }) as typeof find;
          p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
            const value = await update(args);
            if (
              !held &&
              !readerFirst &&
              args.collection ===
                (kind === "price" ? "catalog-price-versions" : "provider-capabilities")
            ) {
              held = true;
              await stop(args.req!);
            }
            return value;
          }) as typeof update;
          return () => {
            p.db.findOne = find;
            p.db.updateOne = update;
          };
        },
        readerFirst ? read : change,
        readerFirst ? change : read,
      );
      const writer = outcomes[readerFirst ? 1 : 0],
        reader = outcomes[readerFirst ? 0 : 1];
      if ("error" in writer) throw writer.error;
      if (readerFirst || kind === "price") {
        if ("error" in reader) throw reader.error;
        assert.deepEqual(reader.value, { case: f.x.saved.case, quote: f.body.quote });
      } else {
        assert.ok("error" in reader);
        assert.equal((reader.error as { status: number }).status, 409);
      }
      assert.equal((await f.row())!.status, "sent");
      assert.deepEqual(await business(), before);
      const stable = await databaseFingerprints(db);
      if (kind === "capability") await assert.rejects(read, { status: 409 });
      else assert.deepEqual(await read(), { case: f.x.saved.case, quote: f.body.quote });
      assert.deepEqual(await databaseFingerprints(db), stable);
    }
    console.log(
      "PASS B11a actual PG271 " +
        kind +
        " both orders: frozen retired price valid, paused qualification409, zero business writes",
    );
  }
}
