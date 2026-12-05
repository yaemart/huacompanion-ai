import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { Staff } from "../../payload-types";
import { catalogVersionCommand as command } from "../../src/server/catalog/pricing";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { validateVersionDraft } from "../../src/lib/catalog-pricing";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { versionIntent } from "./version-command-fixtures";
import { versionRecord } from "./version-storage-fixtures";
import { draftFixture } from "./capability-command-fixtures";
import { databaseFingerprints } from "./database-fingerprints";
export async function versionCommandReview(
  p: Payload,
  db: pg.Client,
  admin: Staff,
  foreignManager: Staff,
) {
  const actor = (staff: Staff) => ({ ...staff, collection: "staff" as const });
  const fixture = async () => {
    const team = await p.create({
      collection: "teams",
      data: { name: "Fictional final review " + randomUUID() },
    });
    const people = [];
    for (const role of ["manager", "operations", "operations"] as const)
      people.push(
        await p.create({
          collection: "staff",
          user: admin,
          data: {
            name: "Fictional review " + role,
            email: randomUUID() + "@example.invalid",
            password: randomUUID(),
            active: true,
            role,
            team: team.id,
          },
        }),
      );
    const [manager, a, b] = people;
    const body = (kind: "price" | "cost" = "price", who = manager) => {
      const value = versionIntent(kind, team.id, who.id);
      value.command.operationKey = randomUUID();
      if (kind === "cost")
        Object.assign(value.command.draft, {
          subjectType: null,
          subjectID: null,
          capabilityID: null,
          scopeRevision: null,
        });
      return value;
    };
    const revise = (
      original: ReturnType<typeof versionIntent>,
      id: number,
      revision: number,
      draft: Record<string, unknown>,
    ) => ({
      ...original,
      expectedActorID: manager.id,
      command: {
        ...original.command,
        action: "revise-draft",
        operationKey: randomUUID(),
        target: id,
        expectedRevision: revision,
        draft,
      },
    });
    return { team, manager, a, b, body, revise };
  };
  const denied = async (run: () => Promise<unknown>, status: number) => {
    const before = await databaseFingerprints(db);
    await assert.rejects(run, (e: unknown) => (e as { status: number }).status === status);
    assert.deepEqual(await databaseFingerprints(db), before, "review refusal preserves all rows");
  };
  const cases: [string, () => Promise<void>][] = [
    [
      "R1 cross-team administrator creation and historical creator",
      async () => {
        const x = await fixture();
        const originals = [x.body("price", admin), x.body("cost", admin)];
        const receipts = [];
        for (const original of originals) {
          const receipt = await command(p, actor(admin), original);
          receipts.push(receipt);
          const revised = x.revise(original, receipt.id, 1, original.command.draft);
          assert.equal((await command(p, actor(x.manager), revised)).revision, 2);
          assert.deepEqual(await command(p, actor(admin), original), {
            ...receipt,
            replayed: true,
          });
          const collection =
            original.command.kind === "price" ? "catalog-price-versions" : "catalog-cost-versions";
          assert.equal(
            (await p.findByID({ collection, id: receipt.id, depth: 0 })).owner,
            admin.id,
          );
        }
        for (const id of [receipts[0].id, 2147483647])
          await denied(
            () =>
              command(p, actor(foreignManager), {
                expectedActorID: foreignManager.id,
                teamID: x.team.id,
                command: {
                  kind: "price",
                  action: "submit",
                  target: id,
                  operationKey: randomUUID(),
                  expectedRevision: 2,
                  reason: "Fictional foreign manager",
                },
              }),
            404,
          );
        const foreignSubject = x.body("cost", admin);
        Object.assign(foreignSubject.command.draft, {
          subjectType: "staff",
          subjectID: foreignManager.id,
        });
        await denied(() => command(p, actor(admin), foreignSubject), 404);
        const backup = await p.create({
          collection: "staff",
          user: admin,
          data: {
            name: "Fictional backup administrator",
            email: randomUUID() + "@example.invalid",
            password: randomUUID(),
            role: "admin",
            active: true,
            team: x.team.id,
          },
        });
        try {
          await p.update({
            collection: "staff",
            id: admin.id,
            user: backup,
            data: { role: "operations" },
          });
          await denied(() => command(p, actor(admin), originals[0]), 403);
          for (let i = 0; i < originals.length; i++)
            assert.equal(
              (
                await command(
                  p,
                  actor(x.manager),
                  x.revise(originals[i], receipts[i].id, 2, originals[i].command.draft),
                )
              ).revision,
              3,
            );
        } finally {
          await p.update({
            collection: "staff",
            id: admin.id,
            user: backup,
            data: { role: "admin" },
          });
        }
      },
    ],
    [
      "R2 legacy untyped cost IDs never infer provider identity",
      async () => {
        const x = await fixture();
        assert.equal(
          (await db.query("SELECT count(*)::int AS n FROM providers WHERE id=$1", [x.a.id])).rows[0]
            .n,
          0,
        );
        const max = Number(
          (await db.query("SELECT coalesce(max(id),0) AS n FROM providers")).rows[0].n,
        );
        assert.ok(max < x.b.id);
        await db.query("SELECT setval(pg_get_serial_sequence('providers','id'),$1,true)", [
          x.b.id - 1,
        ]);
        const provider = await p.create({
          collection: "providers",
          user: admin,
          data: {
            name: "Fictional coincident ID provider",
            email: randomUUID() + "@example.invalid",
            organisation: "Fictional institution",
            phone: "000",
            city: "Shanghai",
            languages: "English",
            capabilities: "Fictional scope",
            categories: ["business"],
            status: "applied",
            reference: randomUUID(),
            requestKey: randomUUID(),
            contentHash: randomUUID(),
            owner: x.a.id,
            team: x.team.id,
          },
        });
        assert.equal(provider.id, x.b.id);
        for (const [i, subject] of [x.a, x.b].entries()) {
          const original = x.body("cost");
          Object.assign(original.command.draft, { subjectID: subject.id });
          const row = await p.create({
            collection: "catalog-cost-versions",
            context: { versionStorageToken },
            data: normalizeVersionRecord("cost", {
              ...versionRecord("cost"),
              owner: x.manager.id,
              version: i + 1,
              definition: validateVersionDraft("cost", original.command.draft, false),
            }),
          });
          const fixed = { ...original.command.draft, subjectType: "staff" };
          assert.equal(
            (await command(p, actor(x.manager), x.revise(original, row.id, 1, fixed))).revision,
            2,
          );
          const loaded = await p.findByID({
            collection: "catalog-cost-versions",
            id: row.id,
            depth: 0,
          });
          assert.equal(loaded.staff, subject.id);
          assert.equal(loaded.provider, null);
          assert.equal(
            (
              await command(
                p,
                actor(x.manager),
                x.revise(original, row.id, 2, { ...fixed, subjectID: null, subjectType: null }),
              )
            ).revision,
            3,
          );
        }
      },
    ],
    [
      "R3 completed scenario cannot reissue a consumed business version",
      async () => {
        const x = await fixture();
        const price = await command(p, actor(x.manager), x.body());
        const priced = await p.findByID({
          collection: "catalog-price-versions",
          id: price.id,
          depth: 0,
        });
        const original = x.body("cost");
        original.command.draft.scopeRevision = priced.scopeRevision;
        const first = await command(p, actor(x.manager), original);
        const capability = await providerCapabilityCommand(p, actor(x.manager), {
          action: "create",
          operationKey: randomUUID(),
          expectedActorID: x.manager.id,
          teamID: x.team.id,
          expectedRevision: 0,
          reason: "Fictional scenario candidate",
          draft: {
            ...draftFixture(),
            productKey: "sh-arrival-assistance",
            actionCode: "arrival-checklist",
            staff: x.a.id,
            owner: x.manager.id,
            backup: null,
          },
        });
        await command(
          p,
          actor(x.manager),
          x.revise(original, first.id, 1, {
            ...original.command.draft,
            subjectType: "staff",
            subjectID: x.a.id,
            capabilityID: capability.id,
          }),
        );
        const second = await command(p, actor(x.manager), {
          ...original,
          command: { ...original.command, operationKey: randomUUID() },
        });
        assert.equal(
          (await p.findByID({ collection: "catalog-cost-versions", id: second.id, depth: 0 }))
            .version,
          2,
        );
      },
    ],
    [
      "R4 replay rechecks original explicit subject after later draft changed subject",
      async () => {
        const x = await fixture();
        const original = x.body("cost");
        Object.assign(original.command.draft, { subjectType: "staff", subjectID: x.a.id });
        const first = await command(p, actor(x.manager), original);
        const revised = x.revise(original, first.id, 1, {
          ...original.command.draft,
          subjectID: x.b.id,
        });
        const second = await command(p, actor(x.manager), revised);
        await p.update({
          collection: "staff",
          id: x.a.id,
          user: admin,
          data: { team: admin.team },
        });
        await denied(() => command(p, actor(x.manager), original), 404);
        const before = await databaseFingerprints(db);
        assert.deepEqual(await command(p, actor(x.manager), revised), {
          ...second,
          replayed: true,
        });
        assert.deepEqual(await databaseFingerprints(db), before);
      },
    ],
    [
      "R5 independent readback checks actual result/bindings and lost read preserves original key",
      async () => {
        const x = await fixture();
        const bound = await command(p, actor(x.manager), x.body());
        for (const [fault, replayStatus] of [
          ["NEW.result=jsonb_set(NEW.result,'{revision}','999999'::jsonb);", 503],
          [`NEW.price_id=${bound.id};`, 503],
          ["NEW.epoch=repeat('0',64);", 409],
        ] as const) {
          await db.query(`CREATE FUNCTION version_readback_fixture() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
          ${fault} RETURN NEW; END $$; CREATE TRIGGER version_readback_fixture BEFORE INSERT ON catalog_version_events
          FOR EACH ROW EXECUTE FUNCTION version_readback_fixture()`);
          const original = x.body();
          try {
            await assert.rejects(
              () => command(p, actor(x.manager), original),
              (e: unknown) => (e as { status: number }).status === 503,
            );
          } finally {
            await db.query(
              "DROP TRIGGER version_readback_fixture ON catalog_version_events; DROP FUNCTION version_readback_fixture()",
            );
          }
          await denied(() => command(p, actor(x.manager), original), replayStatus);
        }
        const original = x.body();
        const find = p.findByID;
        let lost = false;
        p.findByID = new Proxy(find, {
          apply(target, receiver, args) {
            return Reflect.apply(target, receiver, args).then((value: unknown) => {
              if (args[0].collection === "catalog-version-events" && !lost) {
                lost = true;
                throw Error("Fictional committed read response lost");
              }
              return value;
            });
          },
        });
        try {
          await assert.rejects(
            () => command(p, actor(x.manager), original),
            (e: unknown) => (e as { status: number }).status === 503,
          );
        } finally {
          p.findByID = find;
        }
        assert.ok(lost);
        const event = await p.find({
          collection: "catalog-version-events",
          depth: 0,
          limit: 2,
          where: { key: { equals: `${x.manager.id}:${original.command.operationKey}` } },
        });
        assert.equal(event.totalDocs, 1);
        const before = await databaseFingerprints(db);
        const replay = await command(p, actor(x.manager), original);
        assert.equal(replay.replayed, true);
        assert.equal(replay.id, event.docs[0].price);
        assert.deepEqual(await databaseFingerprints(db), before);
        assert.equal(
          (
            await p.count({
              collection: "audit-events",
              where: {
                and: [
                  { entity: { equals: "catalog-price-versions" } },
                  { recordId: { equals: String(replay.id) } },
                ],
              },
            })
          ).totalDocs,
          1,
        );
      },
    ],
  ];
  const failures = [];
  for (const [name, run] of cases) {
    try {
      await run();
      console.log("PASS final " + name);
    } catch (error) {
      failures.push(error);
      console.log("FAIL final " + name);
    }
  }
  if (failures.length) throw new AggregateError(failures, "Version final-review regressions");
}
