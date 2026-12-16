import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { itemizeConfirmedQuote } from "../../src/server/delivery/itemize";
import { confirmQuoteV3 } from "../../src/server/customer/quote-v3-confirm";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { businessTransaction } from "../../src/server/business/service";
import { quoteConfirmFixture } from "./quote-confirm-fixture";
import { approveSingleUnknownLifecycle } from "./quote-lifecycle-fixture";
import { observeLifecycleRace } from "./quote-lifecycle-race-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function deliveryItemizeRaces(p: Payload, db: pg.Client) {
  for (const kind of ["same", "different", "transfer", "replace", "parent"] as const) {
    for (const itemFirst of kind === "transfer" || kind === "replace" ? [true, false] : [true]) {
      const fixture = await quoteConfirmFixture(p);
      const { x } = fixture;
      const { f, quote } = x;
      await confirmQuoteV3(p, fixture.principal, fixture.body);
      const caseID = x.saved.case;
      const parent = () => p.findByID({ collection: "service-cases", id: caseID, depth: 0 });
      if (kind === "different") {
        await p.update({
          collection: "service-cases",
          id: caseID,
          data: { stage: "completed", completedAt: f.at(-1) },
        });
      }
      const original = await parent();
      const replacement =
        kind === "replace"
          ? await approveSingleUnknownLifecycle(p, f, {
              ...f.intent,
              expectedCaseRevision: (await parent()).revision,
              operationKey: randomUUID(),
            })
          : null;
      const send = await replacement?.send();
      const body = {
        protocol: "delivery-itemize-v1",
        caseID,
        quoteID: quote.id,
        quoteRevision: quote.revision,
        contractFingerprint: quote.contractFingerprint,
        expectedActorID: f.operator.id,
        expectedCaseRevision: (await parent()).revision,
        operationKey: randomUUID(),
      };
      const second = await f.refresh(f.operator);
      const itemize = () => itemizeConfirmedQuote(p, f.actor, body);
      const other = () => {
        if (kind === "parent")
          return db.query("UPDATE service_cases SET stage='cancelled' WHERE id=$1", [caseID]);
        if (send) return quoteV3Action(p, f.actor, send);
        if (kind === "transfer")
          return businessTransaction(p, (req) =>
            p.update({
              collection: "inquiries",
              req,
              user: f.admin,
              id: f.own.inquiry.id,
              data: { owner: f.other.id },
            }),
          );
        return itemizeConfirmedQuote(
          p,
          second,
          kind === "same" ? body : { ...body, operationKey: randomUUID() },
        );
      };
      const find = p.db.find.bind(p.db);
      const update = p.db.updateOne.bind(p.db);
      let held = false;
      const [a, b] = await observeLifecycleRace(
        p,
        kind === "parent" ? "transactionid" : kind === "transfer" ? 726281 : 726271,
        (stop) => {
          if (itemFirst) {
            p.db.find = (async (args: Parameters<typeof find>[0]) => {
              const result = await find(args);
              if (
                !held &&
                args.collection === "service-quote-v3-receipts" &&
                args.req?.transactionID
              ) {
                held = true;
                await stop(args.req);
              }
              return result;
            }) as typeof find;
          } else {
            p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
              const result = await update(args);
              if (
                !held &&
                args.collection === (send ? "service-quotes" : "inquiries") &&
                args.req?.transactionID
              ) {
                held = true;
                await stop(args.req);
              }
              return result;
            }) as typeof update;
          }
          return () => {
            p.db.find = find;
            p.db.updateOne = update;
          };
        },
        itemFirst ? itemize : other,
        itemFirst ? other : itemize,
      );
      if ("error" in a) throw a.error;
      if (kind === "parent") {
        assert.ok("error" in b);
        assert.match(String(b.error), /Preserve delivery parent/);
      } else if (!itemFirst || kind === "replace") {
        assert.ok("error" in b);
        assert.equal((b.error as { status: number }).status, kind === "transfer" ? 404 : 409);
      } else if ("error" in b) throw b.error;
      else if (kind !== "transfer") assert.deepEqual(a.value, b.value);
      if (kind === "transfer") await assert.rejects(itemize, { status: 404 });
      if (kind === "different" || kind === "parent") assert.deepEqual(await parent(), original);
      const result = await db.query(
        `SELECT
        (SELECT count(*)::int FROM delivery_batches WHERE service_case_id=$1) batches,
        (SELECT count(*)::int FROM delivery_items WHERE service_case_id=$1) items,
        (SELECT count(*)::int FROM delivery_bindings WHERE service_case_id=$1) bindings,
        (SELECT count(*)::int FROM delivery_events WHERE service_case_id=$1) events,
        (SELECT count(*)::int FROM delivery_receipts WHERE service_case_id=$1) receipts`,
        [caseID],
      );
      const n = Number(itemFirst);
      assert.deepEqual(result.rows, [
        { batches: n, items: n, bindings: n, events: n, receipts: n },
      ]);
      assert.equal((await parent()).acceptedQuote, send && !itemFirst ? null : quote.id);
      if (send) assert.equal((await replacement!.row())!.status, itemFirst ? "draft" : "sent");
      if (send && itemFirst) {
        const before = await parent();
        const alternate = { ...body, operationKey: randomUUID() };
        const duplicate = await itemizeConfirmedQuote(p, f.actor, alternate);
        const history = (await databaseFingerprints(db)).filter((r) =>
          r.table.startsWith("delivery_"),
        );
        const result = await itemize();
        await quoteV3Action(p, f.actor, {
          ...send,
          action: "withdraw",
          operationKey: randomUUID(),
          reason: "Withdraw unused replacement draft",
        });
        assert.equal((await replacement!.row())!.status, "withdrawn");
        const after = await parent();
        assert.deepEqual(after, {
          ...before,
          revision: before.revision + 1,
          updatedAt: after.updatedAt,
        });
        assert.deepEqual(await itemize(), result);
        assert.deepEqual(await itemizeConfirmedQuote(p, f.actor, alternate), duplicate);
        await assert.rejects(
          itemizeConfirmedQuote(p, f.actor, { ...alternate, expectedCaseRevision: after.revision }),
          { status: 409 },
        );
        assert.deepEqual(await databaseFingerprints(db, history), history);
      }
      assert.equal((await confirmQuoteV3(p, fixture.principal, fixture.body)).duplicate, true);
    }
  }
  console.log(
    "PASS DLV02/06/10 PG blockers: same/different key, completed history, transfer and replacement both orders, direct parent update",
  );
}
