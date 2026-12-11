import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import { catalogVersionCommand } from "../../src/server/catalog/pricing";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { observeLifecycleRace } from "./quote-lifecycle-race-fixture";

export async function quoteLifecycleCatalogRaces(p: Payload) {
  for (const kind of ["price", "capability"] as const)
    for (const sendFirst of [false, true]) {
      const x = await quoteLifecycleFixture(p, false);
      const body = await x.send();
      const send = () => quoteV3Action(p, x.f.actor, body);
      const change = () =>
        kind === "price"
          ? catalogVersionCommand(p, x.manager, {
              expectedActorID: x.f.manager.id,
              teamID: x.f.team.id,
              command: {
                kind: "price",
                action: "retire",
                operationKey: randomUUID(),
                target: x.f.price.id,
                expectedRevision: x.f.price.revision,
                reason: "Explicit actual retirement",
              },
            })
          : providerCapabilityCommand(p, x.manager, {
              action: "pause",
              operationKey: randomUUID(),
              expectedActorID: x.f.manager.id,
              teamID: x.f.team.id,
              expectedRevision: x.f.capability.revision,
              id: x.f.capability.id,
              reason: "Explicit actual pause",
            });
      const rawUpdate = p.db.updateOne.bind(p.db),
        update = p.update.bind(p);
      let held = false;
      const outcomes = await observeLifecycleRace(
        p,
        726271,
        (stop) => {
          if (sendFirst)
            p.db.updateOne = (async (args: Parameters<typeof rawUpdate>[0]) => {
              const value = await rawUpdate(args);
              if (!held && args.collection === "service-quotes") {
                held = true;
                await stop(args.req!);
              }
              return value;
            }) as typeof rawUpdate;
          else
            p.update = (async (args: Parameters<typeof update>[0]) => {
              const value = await update(args);
              if (
                !held &&
                args.collection ===
                  (kind === "price" ? "catalog-price-versions" : "provider-capabilities")
              ) {
                held = true;
                await stop(args.req!);
              }
              return value;
            }) as typeof update;
          return () => {
            p.db.updateOne = rawUpdate;
            p.update = update;
          };
        },
        sendFirst ? send : change,
        sendFirst ? change : send,
      );
      const writer = outcomes[sendFirst ? 1 : 0],
        sender = outcomes[sendFirst ? 0 : 1];
      if ("error" in writer) throw writer.error;
      if (sendFirst) {
        if ("error" in sender) throw sender.error;
        assert.ok(sender.value && typeof sender.value === "object");
        assert.deepEqual(await quoteV3Action(p, x.f.actor, body), {
          ...sender.value,
          duplicate: true,
        });
      } else {
        assert.ok("error" in sender);
        assert.equal((sender.error as { status: number }).status, 409);
      }
      assert.equal((await x.row())!.status, sendFirst ? "sent" : "draft");
      assert.equal(
        (await p.findByID({ collection: "service-cases", id: x.saved.case, depth: 0 })).revision,
        body.expectedCaseRevision + (sendFirst ? 1 : 0),
      );
    }
  console.log(
    "PASS B09 actual271 native retirement/capability pause both orders: change-first409 or send-first durable historical receipt, no deadlock",
  );
}
