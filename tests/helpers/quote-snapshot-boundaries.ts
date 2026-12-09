import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Payload, PayloadRequest } from "payload";
import type { ServiceQuote } from "../../payload-types";
import type { QuoteV3Stored } from "../../src/lib/quote-v3-types";
import { quoteV3StorageToken } from "../../src/cms/business/quote-v3-trusted";
export async function checkQuoteSnapshotBoundaries(options: {
  p: Payload;
  db: pg.Client;
  quote: QuoteV3Stored;
  legacy: ServiceQuote;
  adminID: number;
  transaction: <T>(fn: (req: PayloadRequest) => Promise<T>, commit?: boolean) => Promise<T>;
  denied: (fn: () => Promise<unknown>, status?: number) => Promise<void>;
}) {
  const { p, db, quote, legacy, adminID, transaction, denied } = options;
  const failures: unknown[] = [];
  const cases: [string, () => Promise<void>][] = [
    [
      "distinct and relationship privacy",
      async () => {
        const result = await p.findDistinct({
          collection: "service-quotes",
          field: "title",
          limit: 1,
          where: { id: { in: [legacy.id, quote.id] } },
          sort: "title",
        });
        assert.deepEqual(result.values, [{ title: "Public quote 0" }]);
        assert.equal(result.totalDocs, 1);
        const fingerprints = await p.findDistinct({
          collection: "service-quotes",
          field: "contractFingerprint",
          where: { id: { equals: quote.id } },
        });
        assert.deepEqual(fingerprints.values, []);
        assert.equal(fingerprints.totalDocs, 0);
        const parent = await p.findByID({
          collection: "service-cases",
          id: quote.serviceCase,
          depth: 0,
        });
        await p.update({
          collection: "service-cases",
          id: parent.id,
          depth: 0,
          data: { latestQuote: quote.id },
        });
        try {
          const before = await p.count({ collection: "service-quotes" });
          try {
            const populated = await p.findByID({
              collection: "service-cases",
              id: parent.id,
              depth: 1,
            });
            assert.equal(JSON.stringify(populated).includes(quote.contractFingerprint), false);
            assert.ok(populated.latestQuote == null || typeof populated.latestQuote === "number");
          } catch (error) {
            assert.equal((error as { status: number }).status, 503);
          }
          assert.deepEqual(await p.count({ collection: "service-quotes" }), before);
        } finally {
          await p.update({
            collection: "service-cases",
            id: parent.id,
            data: { latestQuote: parent.latestQuote },
          });
        }
      },
    ],
    [
      "caller transaction binding",
      async () => {
        try {
          await denied(
            () =>
              p.update({
                collection: "service-quotes",
                id: quote.id,
                context: { quoteV3StorageToken },
                data: { status: "sent" },
              }),
            503,
          );
        } finally {
          const state = (
            await db.query("SELECT status FROM service_quotes WHERE id=$1", [quote.id])
          ).rows[0].status;
          if (state !== "draft")
            await transaction(
              (req) =>
                p.update({
                  collection: "service-quotes",
                  id: quote.id,
                  req,
                  data: { status: "draft" },
                }),
              true,
            );
        }
        assert.equal(
          (await db.query("SELECT status FROM service_quotes WHERE id=$1", [quote.id])).rows[0]
            .status,
          "draft",
        );
        await denied(
          () =>
            transaction((req) =>
              p.update({
                collection: "service-quotes",
                id: quote.id,
                req: {
                  ...req,
                  context: {
                    quoteV3StorageToken,
                    quoteV3StorageTransactionID: "wrong-transaction",
                  },
                },
                data: { status: "sent" },
              }),
            ),
          503,
        );
      },
    ],
    [
      "integer format create update and SQL",
      async () => {
        const dedupe = randomUUID();
        const { id: unused, ...data } = legacy;
        void unused;
        try {
          await denied(
            () =>
              p.create({
                collection: "service-quotes",
                data: {
                  ...data,
                  dedupe,
                  serviceCase: quote.serviceCase,
                  createdBy: adminID,
                  lineFormat: 2.5,
                },
              }),
            400,
          );
        } finally {
          await db.query("DELETE FROM service_quotes WHERE dedupe=$1", [dedupe]);
        }
        try {
          await denied(
            () =>
              p.update({ collection: "service-quotes", id: legacy.id, data: { lineFormat: 2.5 } }),
            400,
          );
        } finally {
          await db.query("UPDATE service_quotes SET line_format=$2 WHERE id=$1", [
            legacy.id,
            legacy.lineFormat ?? null,
          ]);
        }
        await denied(async () => {
          await db.query("BEGIN");
          try {
            await db.query("UPDATE service_quotes SET line_format=2.5 WHERE id=$1", [legacy.id]);
          } finally {
            await db.query("ROLLBACK");
          }
        });
      },
    ],
  ];
  for (const [name, run] of cases) {
    try {
      await run();
      console.log("PASS quote boundary:", name);
    } catch (error) {
      failures.push(error);
      console.error("FAIL quote boundary:", name, (error as Error).message);
    }
  }
  if (failures.length) throw new AggregateError(failures, "quote storage boundaries failed");
}
