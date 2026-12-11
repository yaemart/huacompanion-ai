import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import { businessAction } from "../../src/server/business/service";
import { businessAIAction } from "../../src/server/business/ai";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { observeLifecycleRace } from "./quote-lifecycle-race-fixture";

export async function quoteLifecycleLegacyRaces(p: Payload) {
  for (const kind of ["stage", "send", "ai"] as const)
    for (const sendFirst of [false, true]) {
      const x = await quoteLifecycleFixture(p, false);
      const body = await x.send();
      const inquiry = await p.findByID({
        collection: "inquiries",
        id: x.f.own.inquiry.id,
        depth: 0,
      });
      const task =
        kind === "ai"
          ? await p.create({
              collection: "business-ai-tasks",
              data: {
                serviceCase: x.saved.case,
                dedupe: randomUUID(),
                fingerprint: randomUUID(),
                status: "succeeded",
                createdBy: x.f.operator.id,
                input: {
                  caseRevision: body.expectedCaseRevision,
                  inquiryUpdatedAt: inquiry.updatedAt,
                },
                result: {},
              },
            })
          : null;
      const legacy = () =>
        kind === "ai"
          ? businessAIAction(p, x.f.operator, {
              action: "adopt",
              id: x.saved.case,
              revision: body.expectedCaseRevision,
              task: task!.id,
              key: randomUUID(),
              checked: true,
              quote: {
                title: "Explicit old AI",
                scope: "Explicit",
                included: "Explicit",
                excluded: "Explicit",
                terms: "Explicit",
                currency: "CNY",
                expiresAt: x.f.at(48),
                lines: [{ label: "Explicit", quantity: 1, unitMinor: 10000 }],
              },
            })
          : businessAction(p, x.f.operator, {
              action: kind,
              id: x.saved.case,
              revision: body.expectedCaseRevision,
              key: randomUUID(),
              quote: x.f.own.quote.id,
              stage: "paused",
              reason: "Explicit old intent",
            });
      const send = () => quoteV3Action(p, x.f.actor, body);
      const update = p.db.updateOne.bind(p.db),
        find = p.db.findOne.bind(p.db);
      let held = false;
      const outcomes = await observeLifecycleRace(
        p,
        726281,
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
            p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
              const value = await find(args);
              if (
                !held &&
                args.collection === "service-quotes" &&
                JSON.stringify(args.where).includes('"lineFormat"')
              ) {
                held = true;
                await stop(args.req!);
              }
              return value;
            }) as typeof find;
          return () => {
            p.db.updateOne = update;
            p.db.findOne = find;
          };
        },
        sendFirst ? send : legacy,
        sendFirst ? legacy : send,
      );
      const sender = outcomes[sendFirst ? 0 : 1],
        old = outcomes[sendFirst ? 1 : 0];
      if ("error" in sender) throw sender.error;
      assert.ok("error" in old);
      assert.equal((old.error as { status: number }).status, 409);
      assert.match(String(old.error), /格式3/);
      assert.equal((await x.row())!.status, "sent");
      const c = await p.findByID({ collection: "service-cases", id: x.saved.case, depth: 0 });
      assert.equal(c.stage, "awaiting-confirmation");
      assert.equal(c.latestQuote, x.quote.id);
      assert.equal(c.revision, body.expectedCaseRevision + 1);
    }
  console.log(
    "PASS B09 actual281 send vs legacy stage/send/AI both orders: old write409, one durable new send, no stale pointer write or deadlock",
  );
}
