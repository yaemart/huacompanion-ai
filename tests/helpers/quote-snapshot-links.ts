import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Payload, PayloadRequest } from "payload";
import type { QuoteV3Stored } from "../../src/lib/quote-v3-types";
import { privateQuoteV3Fixture } from "./quote-v3-protocol-fixture";
import { capabilityFixture } from "./capability-fixtures";
import { versionDraft, versionRecord } from "./version-storage-fixtures";
import { normalizeVersionRecord } from "../../src/lib/catalog-version-storage";
import { validateVersionDraft } from "../../src/lib/catalog-pricing";
import { capabilityWriteToken } from "../../src/cms/catalog-pricing/capabilities";
import { versionStorageToken } from "../../src/cms/catalog-pricing/versions";
export async function checkQuoteSnapshotLinks(options: {
  p: Payload;
  db: pg.Client;
  quote: QuoteV3Stored;
  adminID: number;
  inquiryID: number;
  transaction: <T>(fn: (req: PayloadRequest) => Promise<T>, commit?: boolean) => Promise<T>;
  denied: (fn: () => Promise<unknown>, status?: number) => Promise<void>;
}) {
  const { p, db, quote, adminID, inquiryID, transaction, denied } = options;
  assert.ok(
    (await db.query("SELECT to_regclass('public.service_quote_catalog_links') AS name")).rows[0]
      .name,
    "catalog link storage migration must create its hidden table",
  );
  const { insertQuoteV3CatalogLinks } = await import("../../src/server/business/quote-v3-storage");
  const team = await p.create({
    collection: "teams",
    data: { name: "Fictional quote source team" },
  });
  const foreign = await p.create({
    collection: "teams",
    data: { name: "Fictional foreign source team" },
  });
  const admin = await p.findByID({ collection: "staff", id: adminID });
  const operator = await p.create({
    collection: "staff",
    user: admin,
    data: {
      name: "Fictional source operator",
      email: `${randomUUID()}@example.invalid`,
      password: randomUUID(),
      role: "operations",
      active: true,
      team: team.id,
    },
  });
  await p.update({
    collection: "inquiries",
    user: admin,
    id: inquiryID,
    data: { team: team.id, owner: operator.id },
  });
  const line = quote.lines[0];
  const capability = await p.create({
    collection: "provider-capabilities",
    context: { capabilityWriteToken },
    data: {
      ...capabilityFixture(),
      revision: 1,
      team: team.id,
      staff: operator.id,
      owner: operator.id,
      checkedBy: adminID,
      backup: null,
      productKey: line.productKey,
      actionCode: line.actionCode,
    },
  });
  async function price(teamID: number) {
    const input = { ...versionDraft("price", teamID) } as Record<string, unknown>;
    delete input.kind;
    delete input.scopeRevision;
    return p.create({
      collection: "catalog-price-versions",
      context: { versionStorageToken },
      data: normalizeVersionRecord("price", {
        ...versionRecord("price"),
        owner: operator.id,
        version: line.priceSnapshot.version,
        definition: validateVersionDraft(
          "price",
          {
            ...input,
            actionCode: line.actionCode,
            baseMinor: line.priceSnapshot.baseMinor,
            validFrom: line.priceSnapshot.validFrom,
            validUntil: line.priceSnapshot.validUntil,
            scopeSnapshot: line.priceSnapshot.scopeSnapshot,
          },
          false,
        ),
      }),
    });
  }
  const localPrice = await price(team.id),
    foreignPrice = await price(foreign.id);
  const bundle = privateQuoteV3Fixture();
  Object.assign(bundle.quote, quote);
  bundle.teamID = team.id;
  const reference = bundle.lines[0].reference;
  reference.priceID = localPrice.id;
  reference.priceRevision = 1;
  reference.capabilityID = capability.id;
  reference.subjectID = operator.id;
  reference.responsibilitySources.execution.id = operator.id;
  // Digest-shaped fictional markers here; real immutable definition provenance is B06.
  const ids = await transaction((req) => insertQuoteV3CatalogLinks(p, req, bundle), true);
  assert.equal(ids.length, 1);
  const saved = (await db.query("SELECT * FROM service_quote_catalog_links WHERE id=$1", [ids[0]]))
    .rows[0];
  assert.equal(saved.quote_id, quote.id);
  assert.equal(saved.line_id, line.lineId);
  assert.equal(saved.price_id, localPrice.id);
  assert.equal(saved.capability_id, capability.id);
  assert.equal(saved.staff_id, operator.id);
  assert.equal(saved.provider_id, null);
  assert.deepEqual(saved.definition, reference);
  const constraints = (
    await db.query(
      "SELECT confdeltype FROM pg_constraint WHERE conrelid='service_quote_catalog_links'::regclass AND contype='f'",
    )
  ).rows;
  assert.equal(constraints.length, 6);
  assert.ok(constraints.every((row) => row.confdeltype === "r"));
  await denied(
    () => transaction((req) => insertQuoteV3CatalogLinks(p, { ...req, context: {} }, bundle)),
    503,
  );
  await denied(() => p.find({ collection: "service-quote-catalog-links" }), 503);
  await denied(() => p.count({ collection: "service-quote-catalog-links" }), 503);
  await denied(
    () =>
      p.findByID({
        collection: "service-quote-catalog-links",
        id: ids[0],
        select: { definition: false },
      }),
    503,
  );
  await denied(() => transaction((req) => insertQuoteV3CatalogLinks(p, req, bundle)));
  for (const mutation of [
    (b: typeof bundle) => {
      b.lines[0].lineId = randomUUID();
    },
    (b: typeof bundle) => {
      b.teamID = foreign.id;
    },
    (b: typeof bundle) => {
      b.lines[0].reference.priceID = foreignPrice.id;
    },
    (b: typeof bundle) => {
      b.lines[0].reference.subjectID = adminID + 10000;
      b.lines[0].reference.responsibilitySources.execution.id = adminID + 10000;
    },
    (b: typeof bundle) => {
      b.quote.title = "Different frozen contract";
    },
  ]) {
    const changed = structuredClone(bundle);
    mutation(changed);
    await denied(() => transaction((req) => insertQuoteV3CatalogLinks(p, req, changed)));
  }
  async function rawInsert(lineID: string) {
    await db.query("BEGIN");
    try {
      await db.query("SELECT set_config('hua.quote_v3_link','on',true)");
      await db.query(
        `INSERT INTO service_quote_catalog_links
        (quote_id,line_id,team_id,price_id,capability_id,staff_id,definition) VALUES($1,$2,$3,$4,$5,$6,$7)`,
        [
          quote.id,
          lineID,
          team.id,
          localPrice.id,
          capability.id,
          operator.id,
          JSON.stringify(reference),
        ],
      );
    } finally {
      await db.query("ROLLBACK");
    }
  }
  await denied(() => rawInsert(randomUUID()));
  await denied(() => rawInsert(line.lineId));
  for (const statement of [
    "UPDATE service_quote_catalog_links SET price_id=" + foreignPrice.id,
    "UPDATE service_quote_catalog_links SET line_id='22345678-1234-4234-8234-123456789abc'",
    "DELETE FROM service_quote_catalog_links",
    "TRUNCATE service_quote_catalog_links",
    "DELETE FROM catalog_price_versions WHERE id=" + localPrice.id,
    "DELETE FROM provider_capabilities WHERE id=" + capability.id,
  ])
    await denied(() => db.query(statement));
  console.log(
    "PASS hidden catalog links: exact quote/line/team/subject binding, uniqueness, six RESTRICT FKs and immutable history",
  );
}
