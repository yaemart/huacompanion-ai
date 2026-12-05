import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import type { Staff } from "../../payload-types";
import { catalogVersionCommand as command } from "../../src/server/catalog/pricing";
import { providerCapabilityCommand } from "../../src/server/catalog/capabilities";
import { versionIntent } from "./version-command-fixtures";
import { draftFixture } from "./capability-command-fixtures";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { validateVersionDraft } from "../../src/lib/catalog-pricing";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { versionRecord } from "./version-storage-fixtures";
import { versionCommandQueue } from "./version-command-races";
import { databaseFingerprints } from "./database-fingerprints";
export async function versionCommandReferences(
  p: Payload,
  db: pg.Client,
  staff: Staff[],
  teamID: number,
) {
  const [admin, manager, other, operator] = staff;
  const actor = { ...manager, collection: "staff" as const };
  const fresh = (kind: "price" | "cost" = "cost") => {
    const value = versionIntent(kind, teamID, manager.id);
    value.command.operationKey = randomUUID();
    return value;
  };
  const denied = async (run: () => Promise<unknown>, status: number) => {
    const before = await databaseFingerprints(db);
    await assert.rejects(run, (e: unknown) => (e as { status: number }).status === status);
    assert.deepEqual(await databaseFingerprints(db), before);
  };
  const priceBody = fresh("price");
  priceBody.command.draft.unit = "per-hour";
  const price = await command(p, actor, priceBody);
  const priceRow = await p.findByID({
    collection: "catalog-price-versions",
    id: price.id,
    depth: 0,
  });
  const raw = {
    ...draftFixture(),
    productKey: "sh-arrival-assistance",
    actionCode: "arrival-checklist",
    owner: operator.id,
    staff: operator.id,
    backup: null,
  };
  const cap = await providerCapabilityCommand(p, actor, {
    action: "create",
    operationKey: randomUUID(),
    expectedActorID: manager.id,
    teamID,
    expectedRevision: 0,
    reason: "Fictional pending capability",
    draft: raw,
  });
  const body = fresh();
  Object.assign(body.command.draft, {
    unit: "per-hour",
    scopeRevision: priceRow.scopeRevision,
    subjectID: operator.id,
    capabilityID: cap.id,
  });
  const cost = await command(p, actor, body);
  const move = (action: string, revision: number, s = manager) => ({
    expectedActorID: s.id,
    teamID,
    command: {
      kind: "cost",
      action,
      target: cost.id,
      expectedRevision: revision,
      operationKey: randomUUID(),
      reason: "Fictional scope review",
    },
  });
  assert.equal(
    (await command(p, actor, move("submit", 1))).state,
    "review",
    "pending/paused reference is preparation, not business approval",
  );
  await denied(() => command(p, actor, move("approve", 2)), 503);
  await command(p, { ...other, collection: "staff" }, move("reject", 2, other));
  const mismatch = fresh();
  Object.assign(mismatch.command.draft, body.command.draft, { subjectID: manager.id });
  await denied(() => command(p, actor, mismatch), 409);
  const wrongTeam = fresh();
  Object.assign(wrongTeam.command.draft, body.command.draft, {
    subjectID: staff.at(-1)!.id,
    capabilityID: null,
  });
  await denied(() => command(p, actor, wrongTeam), 404);
  const second = fresh();
  Object.assign(second.command.draft, body.command.draft, {
    subjectID: other.id,
    capabilityID: null,
  });
  const secondResult = await p.create({
    collection: "catalog-cost-versions",
    context: { versionStorageToken },
    data: normalizeVersionRecord("cost", {
      ...versionRecord("cost"),
      owner: manager.id,
      definition: validateVersionDraft("cost", second.command.draft, false),
    }),
  });
  // NULL scenario version1 already exists; filling it with complete scenario version1 cannot silently renumber.
  await denied(
    () =>
      command(p, actor, {
        ...second,
        command: {
          ...second.command,
          action: "revise-draft",
          target: secondResult.id,
          expectedRevision: 1,
          operationKey: randomUUID(),
          draft: body.command.draft,
        },
      }),
    409,
  );
  const editedPrice = {
    ...priceBody,
    command: {
      ...priceBody.command,
      action: "revise-draft",
      target: price.id,
      expectedRevision: 1,
      operationKey: randomUUID(),
      draft: {
        ...priceBody.command.draft,
        scopeSnapshot: {
          ...(priceBody.command.draft.scopeSnapshot as object),
          included: "New fictional scope",
        },
      },
    },
  };
  await command(p, actor, editedPrice);
  const ackBefore = await databaseFingerprints(db);
  assert.deepEqual(
    await command(p, actor, body),
    { ...cost, replayed: true },
    "old receipt independent of later price change",
  );
  assert.deepEqual(await databaseFingerprints(db), ackBefore);
  await denied(() => command(p, actor, move("submit", 3)), 409);
  await p.update({ collection: "staff", id: operator.id, user: admin, data: { active: false } });
  assert.equal(
    (await command(p, actor, body)).replayed,
    true,
    "paused candidate preserves old intention",
  );
  await p.update({
    collection: "staff",
    id: operator.id,
    user: admin,
    data: { team: staff.at(-1)!.team },
  });
  await denied(() => command(p, actor, body), 404);
  await p.update({
    collection: "staff",
    id: operator.id,
    user: admin,
    data: { team: teamID, active: true },
  });
  const queued = versionCommandQueue(p, db);
  const latestPrice = await p.findByID({
    collection: "catalog-price-versions",
    id: price.id,
    depth: 0,
  });
  const raced = () => ({
    ...body,
    command: {
      ...body.command,
      operationKey: randomUUID(),
      draft: { ...body.command.draft, scopeRevision: latestPrice.scopeRevision },
    },
  });
  const transfer = () =>
    p.update({
      collection: "staff",
      id: operator.id,
      user: admin,
      data: { team: staff.at(-1)!.team },
    });
  const forward = await queued(
    "staff",
    (args) => args.originalDoc?.id === operator.id,
    transfer,
    () => command(p, actor, raced()),
    726281,
  );
  assert.ok("value" in forward.writer && "error" in forward.follower);
  assert.equal((forward.follower.error as { status: number }).status, 404);
  await p.update({ collection: "staff", id: operator.id, user: admin, data: { team: teamID } });
  const racedBody = raced();
  const reverse = await queued(
    "audit-events",
    (args) => args.data.action === "catalog:create-draft",
    () => command(p, actor, racedBody),
    transfer,
    726281,
  );
  assert.ok("value" in reverse.writer && "value" in reverse.follower);
  await denied(() => command(p, actor, racedBody), 404);
  await p.update({ collection: "staff", id: operator.id, user: admin, data: { team: teamID } });
  const snapshot = await databaseFingerprints(db);
  // Projection corruption is tested by injecting only a read boundary, without updating immutable history.
  const find = p.find;
  p.find = new Proxy(find, {
    apply(target, receiver, args) {
      const value = Reflect.apply(target, receiver, args) as ReturnType<typeof find>;
      return value.then((r) => {
        if (args[0].collection === "catalog-cost-versions" && r.docs[0]?.id === cost.id)
          return { ...r, docs: r.docs.map((d) => ({ ...d, scopeRevision: "0".repeat(64) })) };
        return r;
      });
    },
  });
  try {
    await denied(() => command(p, actor, body), 503);
  } finally {
    p.find = find;
  }
  assert.deepEqual(await databaseFingerprints(db), snapshot);
  console.log(
    "PASS cost exact subject/action/scope, pending references without sale approval, NULL scenario collision, changed price and moved-subject replay refusal",
  );
}
