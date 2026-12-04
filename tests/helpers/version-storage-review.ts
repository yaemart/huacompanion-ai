import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { validateVersionDraft, type VersionKind } from "../../src/lib/catalog-pricing";
import { versionDraft, versionRecord } from "./version-storage-fixtures";
import { databaseFingerprints } from "./database-fingerprints";
type Refs = { team: number; owner: number; capability: number; admin: number };
const context = { versionStorageToken };
const slug = (kind: VersionKind) => `catalog-${kind}-versions` as const;
function data(kind: VersionKind, version: number, refs: Refs) {
  return normalizeVersionRecord(kind, {
    ...versionRecord(kind),
    owner: refs.owner,
    version,
    definition: versionDraft(kind, refs.team, refs.owner, refs.capability),
  });
}
async function refused(db: pg.Client, run: () => Promise<unknown>, code: string | number) {
  const before = await databaseFingerprints(db);
  await assert.rejects(run, (e: unknown) =>
    typeof code === "number"
      ? (e as { status: number }).status === code
      : (e as { code: string }).code === code,
  );
  assert.deepEqual(await databaseFingerprints(db), before);
}
export async function reviewDrafts(p: Payload, db: pg.Client, refs: Refs) {
  for (const kind of ["price", "cost"] as const) {
    const full = data(kind, 101, refs);
    const definition = full.definition;
    const initial =
      kind === "price"
        ? definition
        : {
            ...definition,
            fulfillment: null,
            subjectType: null,
            subjectID: null,
            capabilityID: null,
            scenarioKey: null,
          };
    const row = await p.create({
      collection: slug(kind),
      context,
      depth: 0,
      data: normalizeVersionRecord(kind, {
        ...versionRecord(kind),
        owner: refs.owner,
        version: 101,
        definition: initial,
      }),
    });
    let next = definition;
    if (definition.kind === "price") {
      const { kind: unused, scopeRevision, ...raw } = definition;
      void unused;
      void scopeRevision;
      next = validateVersionDraft(
        "price",
        {
          ...raw,
          validFrom: "2027-01-02T00:00:00.321Z",
          scopeSnapshot: { ...definition.scopeSnapshot, included: "Changed fictional scope" },
        },
        false,
      );
    }
    const updated = await p.update({
      collection: slug(kind),
      id: row.id,
      context,
      depth: 0,
      data: { definition: next, revision: 2 },
    });
    const expected = normalizeVersionRecord(
      kind,
      { ...row, definition: next, revision: 2 },
      { ...row },
    );
    for (const [key, value] of Object.entries(expected))
      assert.deepEqual(Reflect.get(updated, key), value);
    await refused(
      db,
      () =>
        p.update({
          collection: slug(kind),
          id: row.id,
          context,
          data: { definition: next, revision: 3, team: refs.team + 1000 },
        }),
      400,
    );
  }
  console.log(
    "PASS review real Payload definition-only price scope/date and cost scenario update; contradictory explicit projection denied",
  );
}
export async function reviewNumbers(p: Payload, db: pg.Client, refs: Refs) {
  for (const kind of ["price", "cost"] as const) {
    const base = data(kind, 102, refs);
    for (const patch of [{ version: "102" }, { version: "102tail" }, { revision: "1tail" }])
      await refused(
        db,
        () =>
          p.create({
            collection: slug(kind),
            context,
            data: { ...base, ...patch } as unknown as typeof base,
          }),
        400,
      );
    const row = await p.create({ collection: slug(kind), context, data: base, depth: 0 });
    for (const revision of ["2", "2tail"])
      await refused(
        db,
        () =>
          p.update({
            collection: slug(kind),
            id: row.id,
            context,
            data: { revision: revision as unknown as number },
          }),
        400,
      );
  }
  console.log(
    "PASS review number strings/trailing text rejected before Payload parseFloat; all-table zero writes",
  );
}
export async function reviewIdentity(p: Payload, db: pg.Client, refs: Refs) {
  for (const kind of ["price", "cost"] as const) {
    const table = `catalog_${kind}_versions`;
    const row = await p.create({
      collection: slug(kind),
      context,
      depth: 0,
      data: data(kind, 103, refs),
    });
    await refused(
      db,
      () => db.query(`UPDATE ${table} SET id=id+10000,revision=2 WHERE id=$1`, [row.id]),
      "23514",
    );
    await p.update({
      collection: slug(kind),
      context,
      id: row.id,
      data: { state: "review", revision: 2 },
      depth: 0,
    });
    await p.update({
      collection: slug(kind),
      context,
      id: row.id,
      data: {
        state: "effective",
        revision: 3,
        reviewedBy: refs.admin,
        reviewedAt: "2026-12-05T00:00:00.000Z",
        reviewReason: "Fictional approval",
      },
      depth: 0,
    });
    await refused(
      db,
      () =>
        db.query(
          `UPDATE ${table} SET id=id+20000,revision=4,state='retired',retire_reason='Fictional retirement' WHERE id=$1`,
          [row.id],
        ),
      "23514",
    );
    assert.equal(
      (await p.findByID({ collection: slug(kind), id: row.id, depth: 0 })).state,
      "effective",
    );
  }
  console.log(
    "PASS review both tables preserve primary id during otherwise valid draft revision and retirement",
  );
}
export async function reviewReasons(p: Payload, db: pg.Client, refs: Refs) {
  for (const kind of ["price", "cost"] as const) {
    const table = `catalog_${kind}_versions`;
    const row = await p.create({
      collection: slug(kind),
      context,
      depth: 0,
      data: data(kind, 104, refs),
    });
    await p.update({
      collection: slug(kind),
      context,
      id: row.id,
      data: { state: "review", revision: 2 },
      depth: 0,
    });
    const spaces = ["\t", "\n", "\r\f", "\u00a0", "\ufeff", "\u1680\u2000\u202f\u3000"];
    for (const reason of spaces)
      await refused(
        db,
        () =>
          db.query(
            `UPDATE ${table} SET state='effective',revision=3,reviewed_by_id=$2,reviewed_at='2026-12-05T00:00:00.000Z',review_reason=$3 WHERE id=$1`,
            [row.id, refs.admin, reason],
          ),
        "23514",
      );
    await p.update({
      collection: slug(kind),
      context,
      id: row.id,
      data: {
        state: "effective",
        revision: 3,
        reviewedBy: refs.admin,
        reviewedAt: "2026-12-05T00:00:00.000Z",
        reviewReason: "Fictional meaningful approval",
      },
      depth: 0,
    });
    for (const reason of spaces)
      await refused(
        db,
        () =>
          db.query(`UPDATE ${table} SET state='retired',revision=4,retire_reason=$2 WHERE id=$1`, [
            row.id,
            reason,
          ]),
        "23514",
      );
  }
  console.log(
    "PASS review SQL rejects ASCII/Unicode whitespace-only reasons in otherwise valid approve/retire transitions",
  );
}
