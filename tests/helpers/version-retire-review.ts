import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { catalogVersionCommand as command } from "../../src/server/catalog/pricing";
import { parseCatalogIntent } from "../../src/lib/catalog-version-command";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { databaseFingerprints } from "./database-fingerprints";
import type { RetireFixture } from "./version-retire-fixture";
export async function retireBindings(p: Payload, db: pg.Client, x: RetireFixture) {
  const actor = x.actors.get(x.manager.id)!;
  const errors: Error[] = [];
  for (const name of ["same-kind wrong retired target", "opposite-kind same numeric ID"]) {
    const cross = name.startsWith("opposite");
    let original: { id: number; kind: "price" };
    let target: number;
    if (cross) {
      original = { id: x.prices[3].id, kind: "price" };
      target = x.costs[3].id;
      assert.equal(original.id, target, "fixture must exercise actual numeric identity collision");
      const context = { versionStorageToken };
      await p.update({
        collection: "catalog-price-versions",
        id: original.id,
        context,
        data: { state: "review", revision: 2 },
      });
      await p.update({
        collection: "catalog-price-versions",
        id: original.id,
        context,
        data: {
          state: "effective",
          revision: 3,
          reviewedBy: x.admin.id,
          reviewedAt: "2026-12-05T00:00:00.000Z",
          reviewReason: "Fictional collision history",
        },
      });
    } else {
      const a = await x.fresh("price"),
        b = await x.fresh("price");
      original = { id: a.id, kind: "price" };
      target = b.id;
      await command(p, actor, x.intent(b));
    }
    const body = x.intent(original);
    if (cross) body.command.reason = "Fictional history";
    const result = {
      operationKey: body.command.operationKey,
      kind: "price",
      id: target,
      revision: 4,
      state: "retired",
      replayed: false,
    };
    const hash = (s: string) => createHmac("sha256", p.secret).update(s).digest("hex");
    await p.create({
      collection: "catalog-version-events",
      context: { versionStorageToken },
      data: {
        key: `${x.manager.id}:${body.command.operationKey}`,
        actor: x.manager.id,
        team: x.team.id,
        kind: cross ? "cost" : "price",
        price: cross ? null : target,
        cost: cross ? target : null,
        action: "retire",
        operationKey: body.command.operationKey,
        epoch: hash("catalog-epoch-v1"),
        inputDigest: hash("catalog-input-v1:" + JSON.stringify(parseCatalogIntent(body))),
        resultDigest: hash(
          "catalog-result-v1:" +
            JSON.stringify([
              result.operationKey,
              result.kind,
              result.id,
              result.revision,
              result.state,
              false,
            ]),
        ),
        result,
      },
    });
    const before = await databaseFingerprints(db);
    try {
      await assert.rejects(
        () => command(p, actor, body),
        (e: unknown) => (e as { status: number }).status === 503,
      );
    } catch (error) {
      errors.push(new Error(name, { cause: error }));
    }
    assert.deepEqual(await databaseFingerprints(db), before);
    assert.equal(
      (await p.findByID({ collection: "catalog-price-versions", id: original.id })).state,
      "effective",
    );
  }
  if (errors.length) throw new AggregateError(errors, "Retirement binding failures");
  console.log(
    "PASS retirement signed same-kind wrong-target and opposite-kind same-ID refuse503, original remains effective, all-table zero writes",
  );
}
