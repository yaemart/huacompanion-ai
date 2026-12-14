import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { businessAIAction } from "../../src/server/business/ai";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { businessAction } from "../../src/server/business/service";
import { quoteCommandFixture } from "./quote-command-fixture";
import { observeLifecycleRace } from "./quote-lifecycle-race-fixture";

export async function quoteAcceptanceRaces(p: Payload, db: pg.Client) {
  for (const action of ["send", "stage", "ai"] as const) {
    for (const newFirst of [false, true]) {
      const f = await quoteCommandFixture(p);
      const id = f.own.c.id;
      const offer = {
        title: "Former format offer",
        scope: "Coordination",
        included: "Appointment",
        excluded: "Transport",
        terms: "By appointment",
        currency: "CNY",
        expiresAt: f.at(48),
        lines: [{ label: "Coordination", quantity: 1, unitMinor: 10000, serviceSource: "company" }],
      };
      const currentCase = () => p.findByID({ collection: "service-cases", id, depth: 0 });
      let oldQuote = f.own.quote.id;
      if (action === "send") {
        const prepare = async (
          actor: typeof f.operator,
          kind: string,
          fields: Record<string, unknown>,
        ) =>
          businessAction(p, actor, {
            action: kind,
            id,
            revision: (await currentCase()).revision,
            key: randomUUID(),
            ...fields,
          });
        await prepare(f.operator, "quote", { quote: { ...offer, lineFormat: 2 } });
        const drafts = await p.find({
          collection: "service-quotes",
          where: { and: [{ serviceCase: { equals: id } }, { status: { equals: "draft" } }] },
          depth: 0,
          limit: 2,
        });
        assert.equal(drafts.totalDocs, 1);
        oldQuote = drafts.docs[0].id;
        await prepare(f.operator, "submit-review", { quote: oldQuote });
        const pending = await p.findByID({ collection: "service-quotes", id: oldQuote, depth: 0 });
        await prepare(f.manager, "review", {
          quote: oldQuote,
          quoteUpdatedAt: pending.updatedAt,
          decision: "approved",
          reason: "Independently reviewed legacy offer",
        });
      }
      const c = await currentCase();
      const oldKey = randomUUID();
      const task =
        action === "ai"
          ? await p.create({
              collection: "business-ai-tasks",
              data: {
                serviceCase: id,
                dedupe: randomUUID(),
                fingerprint: randomUUID(),
                status: "succeeded",
                createdBy: f.operator.id,
                result: {},
                input: {
                  caseRevision: c.revision,
                  inquiryUpdatedAt: (
                    await p.findByID({ collection: "inquiries", id: f.own.inquiry.id })
                  ).updatedAt,
                },
              },
            })
          : null;
      const legacy = () =>
        task
          ? businessAIAction(p, f.operator, {
              action: "adopt",
              id,
              task: task.id,
              revision: c.revision,
              checked: true,
              quote: offer,
            })
          : businessAction(p, f.operator, {
              action,
              id,
              revision: c.revision,
              key: oldKey,
              quote: oldQuote,
              stage: "paused",
              reason: "Explicit fictional pause",
            });
      const save = () =>
        quoteV3Action(p, f.actor, { ...f.intent, expectedCaseRevision: c.revision });
      const rawCreate = p.db.create.bind(p.db),
        update = p.update.bind(p);
      const [winner, loser] = await observeLifecycleRace(
        p,
        726281,
        (stop) => {
          if (newFirst)
            p.db.create = (async (args: Parameters<typeof rawCreate>[0]) => {
              const row = await rawCreate(args);
              if (args.collection === "service-quotes" && args.data.lineFormat === 3)
                await stop(args.req!);
              return row;
            }) as typeof rawCreate;
          else
            p.update = (async (args: Parameters<typeof update>[0]) => {
              const row = await update(args);
              if (args.collection === "service-cases" && args.id === id) await stop(args.req!);
              return row;
            }) as typeof update;
          return () => {
            p.db.create = rawCreate;
            p.update = update;
          };
        },
        newFirst ? save : legacy,
        newFirst ? legacy : save,
      );
      if ("error" in winner) throw winner.error;
      assert.ok("error" in loser);
      assert.equal((loser.error as { status: number }).status, 409);
      if (newFirst) assert.match(String(loser.error), /格式3/);
      const current = await p.findByID({ collection: "service-cases", id, depth: 0 });
      assert.equal(current.revision, c.revision + 1);
      const events = await db.query(
        "SELECT action FROM service_events WHERE service_case_id=$1 AND dedupe=ANY($2) ORDER BY id",
        [
          id,
          [
            task ? "ai-adopt:" + task.id : `staff:${f.operator.id}:${oldKey}`,
            `quote-v3:staff:${f.operator.id}:${f.intent.operationKey}`,
          ],
        ],
      );
      assert.deepEqual(events.rows, [{ action: newFirst ? "quote" : task ? "ai-adopt" : action }]);
      const stored = await db.query(
        "SELECT (SELECT count(*)::int FROM service_quotes WHERE service_case_id=$1 AND line_format=3) AS quotes," +
          "(SELECT count(*)::int FROM service_quote_v3_receipts WHERE operation_key=$2) AS receipts",
        [id, f.intent.operationKey],
      );
      assert.deepEqual(stored.rows, [{ quotes: Number(newFirst), receipts: Number(newFirst) }]);
      if (action === "stage") assert.equal(current.stage, newFirst ? c.stage : "paused");
      if (action === "send") assert.equal(current.latestQuote, newFirst ? c.latestQuote : oldQuote);
      if (task)
        assert.equal(
          (await p.findByID({ collection: "business-ai-tasks", id: task.id })).status,
          newFirst ? "succeeded" : "adopted",
        );
      console.log(
        "PASS B15 first format 3 save versus legacy",
        action,
        newFirst ? "new-first" : "old-first",
        "one committed writer",
      );
    }
  }
}
