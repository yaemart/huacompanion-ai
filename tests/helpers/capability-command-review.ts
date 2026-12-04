import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { Staff } from "../../payload-types";
import { providerCapabilityCommand as command } from "../../src/server/catalog/capabilities";
import { draftFixture } from "./capability-command-fixtures";
import { databaseFingerprints } from "./database-fingerprints";

export async function capabilityDepth(p: Payload, manager: Staff, ownerID: number, teamID: number) {
  const provider = (
    await p.find({
      collection: "providers",
      depth: 0,
      limit: 1,
      where: { team: { equals: teamID } },
    })
  ).docs[0];
  assert.ok(provider);
  const draft = {
    ...draftFixture(),
    subjectType: "provider",
    provider: provider.id,
    staff: null,
    owner: ownerID,
    backup: null,
  };
  let writing = 0;
  const rich: { collection: string; select: unknown }[] = [];
  const originals = { create: p.create, update: p.update, find: p.find, findByID: p.findByID };
  const onWrite = {
    apply(target: (...args: never[]) => Promise<unknown>, receiver: unknown, args: unknown[]) {
      const active = ["provider-capabilities", "audit-events", "capability-operations"].includes(
        (args[0] as { collection: string }).collection,
      );
      if (active) writing++;
      return (Reflect.apply(target, receiver, args) as Promise<unknown>).finally(() => {
        if (active) writing--;
      });
    },
  };
  const onRead = {
    apply(target: (...args: never[]) => unknown, receiver: unknown, args: unknown[]) {
      const { collection, select } = args[0] as {
        collection: string;
        select?: Record<string, unknown>;
      };
      if (writing && ["staff", "providers"].includes(collection)) {
        const fields = Object.entries(select ?? {})
          .filter(([, value]) => value === true)
          .map(([key]) => key);
        if (
          !fields.length ||
          fields.some((key) => !["id", "active", "team", "status"].includes(key))
        )
          rich.push({ collection, select });
      }
      return Reflect.apply(target, receiver, args);
    },
  };
  p.create = new Proxy<typeof p.create>(p.create, onWrite);
  p.update = new Proxy<typeof p.update>(p.update, onWrite);
  p.find = new Proxy<typeof p.find>(p.find, onRead);
  p.findByID = new Proxy<typeof p.findByID>(p.findByID, onRead);
  try {
    const base = {
      operationKey: randomUUID(),
      expectedActorID: manager.id,
      teamID,
      expectedRevision: 0,
      reason: "Fictional minimal write projection",
      draft,
    };
    const actor = { ...manager, collection: "staff" as const };
    const created = await command(p, actor, { ...base, action: "create" });
    await command(p, actor, {
      ...base,
      action: "revise",
      id: created.id,
      expectedRevision: 1,
      operationKey: randomUUID(),
    });
    assert.deepEqual(
      rich,
      [],
      "capability/audit/receipt create and update must not populate rich staff/provider reads",
    );
  } finally {
    p.create = originals.create;
    p.update = originals.update;
    p.find = originals.find;
    p.findByID = originals.findByID;
  }
  console.log("PASS capability write results use depth0 without rich staff/provider population");
}

export async function capabilityDeferredCommit(
  p: Payload,
  db: pg.Client,
  manager: Staff,
  ownerID: number,
  teamID: number,
) {
  const body = {
    action: "create",
    operationKey: randomUUID(),
    expectedActorID: manager.id,
    teamID,
    expectedRevision: 0,
    reason: "Fictional deferred COMMIT failure",
    draft: { ...draftFixture(), staff: ownerID, owner: ownerID, backup: null },
  };
  await db.query(`CREATE FUNCTION capability_fixture_deferred() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Fictional deferred COMMIT constraint' USING ERRCODE='23514'; END $$;
    CREATE CONSTRAINT TRIGGER capability_fixture_deferred AFTER INSERT ON capability_operations
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION capability_fixture_deferred()`);
  const before = await databaseFingerprints(db);
  const actor = { ...manager, collection: "staff" as const };
  try {
    await assert.rejects(
      () => command(p, actor, body),
      (error: unknown) => (error as { status: number }).status === 503,
    );
    assert.deepEqual(
      await databaseFingerprints(db),
      before,
      "COMMIT-time failure leaves no capability/audit/receipt rows",
    );
  } finally {
    await db.query(
      "DROP TRIGGER capability_fixture_deferred ON capability_operations; DROP FUNCTION capability_fixture_deferred()",
    );
  }
  const recovered = await command(p, actor, body);
  assert.equal(recovered.replayed, false);
  assert.equal(recovered.revision, 1);
  assert.deepEqual(await command(p, actor, body), { ...recovered, replayed: true });
  console.log(
    "PASS real deferred COMMIT failure returns503 with zero rows; original key succeeds after rollback",
  );
}
