import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import { catalogVersionCommand } from "../../src/server/catalog/pricing";
import type { quoteCommandFixture } from "./quote-command-fixture";

export function acceptancePrices(p: Payload, f: Awaited<ReturnType<typeof quoteCommandFixture>>) {
  function command(actorID: number, body: Record<string, unknown>) {
    return catalogVersionCommand(p, f.actors.get(actorID)!, {
      expectedActorID: actorID,
      teamID: f.team.id,
      command: { kind: "price", operationKey: randomUUID(), ...body },
    });
  }
  return {
    retire: (price: { id: number; revision: number }) =>
      command(f.manager.id, {
        action: "retire",
        target: price.id,
        expectedRevision: price.revision,
        reason: "Fictional routine price retirement",
      }),
    async createReplacement() {
      const draft: Record<string, unknown> = {
        ...(f.price.definition as Record<string, unknown>),
        baseMinor: 22222,
      };
      delete draft.kind;
      delete draft.scopeRevision;
      const created = await command(f.manager.id, {
        action: "create-draft",
        expectedRevision: 0,
        reason: "Fictional updated price",
        draft,
      });
      const submitted = await command(f.manager.id, {
        action: "submit",
        expectedRevision: created.revision,
        target: created.id,
        reason: "Review replacement price",
      });
      const approved = await command(f.admin.id, {
        action: "approve",
        expectedRevision: submitted.revision,
        target: created.id,
        reason: "Independent fictional review, pricing=B15-version-B",
      });
      return p.findByID({ collection: "catalog-price-versions", id: approved.id, depth: 0 });
    },
  };
}
