import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteConfirmFixture, type ConfirmUnderTest } from "./quote-confirm-fixture";
import { observeLifecycleRace } from "./quote-lifecycle-race-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { businessTransaction } from "../../src/server/business/service";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { QuoteV3CommitUnknown } from "../../src/server/business/quote-v3-transaction";
import { authenticateQuoteV3Customer } from "../../src/server/customer/quote-v3-auth";
import { customerHash } from "../../src/lib/customer";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { catalogVersionCommand } from "../../src/server/catalog/pricing";

export async function quoteConfirmRaces(p: Payload, db: pg.Client, confirm: ConfirmUnderTest) {
  const business = async () =>
    (await databaseFingerprints(db)).filter((row) => /^service_|^workflow_/.test(row.table));
  for (const kind of ["view", "confirm", "logout", "disable", "rebind", "switch"] as const) {
    for (const confirmFirst of [false, true]) {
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
      const call = () => confirm(p, f.principal, f.body);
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
                revocationReason: "Explicit concurrent native grant revocation",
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
      const update = p.db.updateOne.bind(p.db);
      const updateGlobal = p.db.updateGlobal.bind(p.db);
      let held = false;
      const outcomes = await observeLifecycleRace(
        p,
        726281,
        (stop) => {
          p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
            const value = await update(args);
            if (!held && args.collection === (confirmFirst ? "service-quotes" : collection)) {
              held = true;
              await stop(args.req!);
            }
            return value;
          }) as typeof update;
          p.db.updateGlobal = (async (args: Parameters<typeof updateGlobal>[0]) => {
            const value = await updateGlobal(args);
            if (!held && !confirmFirst && kind === "switch") {
              held = true;
              await stop(args.req!);
            }
            return value;
          }) as typeof updateGlobal;
          return () => {
            p.db.updateOne = update;
            p.db.updateGlobal = updateGlobal;
          };
        },
        confirmFirst ? call : change,
        confirmFirst ? change : call,
      );
      const writer = outcomes[confirmFirst ? 1 : 0],
        reader = outcomes[confirmFirst ? 0 : 1];
      if ("error" in writer) throw writer.error;
      const status = kind === "view" || kind === "confirm" ? 404 : 401;
      if (confirmFirst) {
        if ("error" in reader) assert.ok(reader.error instanceof QuoteV3CommitUnknown);
        assert.equal((await f.row())!.status, "accepted");
      } else {
        assert.ok("error" in reader);
        assert.equal((reader.error as { status: number }).status, status);
        assert.equal((await f.row())!.status, "sent");
        assert.deepEqual(await business(), before);
      }
      const denied = await databaseFingerprints(db);
      await assert.rejects(call, { status });
      assert.deepEqual(await databaseFingerprints(db), denied);
      if (confirmFirst) {
        if (kind === "view" || kind === "confirm") {
          assert.ok(source);
          await p.create({
            collection: "customer-grant-sources",
            context: { customerAccessWriteToken },
            data: {
              grant: source.grant.id,
              kind: "independent",
              evidence: "New fictional authorization after revocation",
              reason: "Explicit restore for original receipt recovery",
              createdBy: f.x.f.admin.id,
              grantedAt: new Date().toISOString(),
            },
          });
        }
        if (kind === "disable")
          await p.update({
            collection: "customer-accounts",
            id: f.customer.account.id,
            data: { active: true },
          });
        if (kind === "switch")
          await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
        const token = randomUUID().replaceAll("-", "").repeat(2);
        await p.create({
          collection: "customer-sessions",
          data: {
            customer: f.customer.account.id,
            tokenHash: customerHash(token),
            expiresAt: new Date(Date.now() + 86400000).toISOString(),
          },
        });
        const current = await authenticateQuoteV3Customer(
          p,
          new Headers({ cookie: `hua-customer=${token}` }),
        );
        const stable = await databaseFingerprints(db);
        assert.deepEqual(await confirm(p, current, f.body), {
          case: f.x.saved.case,
          quote: f.body.quote,
          duplicate: true,
        });
        assert.deepEqual(await databaseFingerprints(db), stable);
      }
    }
    console.log(
      "PASS B11 actual PG281 " +
        kind +
        " both orders: authority-first denial zero business writes; confirm-first durable receipt, current-authority-first replay and fresh Cookie original-key recovery",
    );
  }
  for (const kind of ["price", "capability"] as const) {
    for (const confirmFirst of [false, true]) {
      const f = await quoteConfirmFixture(p);
      const before = await business();
      const call = () => confirm(p, f.principal, f.body);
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
                reason: "Explicit actual concurrent normal retirement",
              },
            })
          : providerCapabilityCommand(p, f.x.manager, {
              action: "pause",
              operationKey: randomUUID(),
              expectedActorID: f.x.f.manager.id,
              teamID: f.x.f.team.id,
              expectedRevision: f.x.f.capability.revision,
              id: f.x.f.capability.id,
              reason: "Explicit actual concurrent capability pause",
            });
      const update = p.db.updateOne.bind(p.db);
      let held = false;
      const outcomes = await observeLifecycleRace(
        p,
        726271,
        (stop) => {
          p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
            const value = await update(args);
            if (
              !held &&
              args.collection ===
                (confirmFirst
                  ? "service-quotes"
                  : kind === "price"
                    ? "catalog-price-versions"
                    : "provider-capabilities")
            ) {
              held = true;
              await stop(args.req!);
            }
            return value;
          }) as typeof update;
          return () => {
            p.db.updateOne = update;
          };
        },
        confirmFirst ? call : change,
        confirmFirst ? change : call,
      );
      const writer = outcomes[confirmFirst ? 1 : 0],
        reader = outcomes[confirmFirst ? 0 : 1];
      if ("error" in writer) throw writer.error;
      if (confirmFirst || kind === "price") {
        if ("error" in reader) throw reader.error;
        assert.equal((await f.row())!.status, "accepted");
        const stable = await databaseFingerprints(db);
        assert.deepEqual(await call(), {
          case: f.x.saved.case,
          quote: f.body.quote,
          duplicate: true,
        });
        assert.deepEqual(await databaseFingerprints(db), stable);
      } else {
        assert.ok("error" in reader);
        assert.equal((reader.error as { status: number }).status, 409);
        assert.deepEqual(await business(), before);
      }
    }
    console.log(
      "PASS B11 actual PG271 " +
        kind +
        " both orders: frozen retired price accepted, current paused capability blocks first confirmation, durable replay unchanged",
    );
  }
}
