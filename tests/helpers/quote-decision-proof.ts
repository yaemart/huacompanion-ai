import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteV3Integer } from "../../src/lib/quote-v3-contract";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import { quoteCatalogContext } from "../../src/server/business/quote-v3-catalog";
import {
  prepareQuoteV3Decision,
  writeQuoteV3ReviewProof,
  verifyQuoteV3ReviewProof,
} from "../../src/server/business/quote-v3-revalidate";
import { quoteDecisionFixture } from "./quote-decision-fixture";
import { databaseFingerprints } from "./database-fingerprints";
import { readQuoteV3Receipt } from "../../src/server/business/quote-v3-receipts";
import { parseQuoteV3StaffCommand } from "../../src/lib/quote-v3-protocol";
import { sql } from "@payloadcms/db-postgres";
import { executeSQL } from "../../src/server/db-types";

export async function quoteDecisionProof(p: Payload, db: pg.Client) {
  const x = await quoteDecisionFixture(p);
  const body = await x.decision();
  const result = await quoteV3Action(p, x.manager, body);
  const proof = (
    await db.query("SELECT * FROM service_quote_v3_review_proofs WHERE review_event_id=$1", [
      result.eventID,
    ])
  ).rows[0];
  const event = (await db.query("SELECT * FROM service_events WHERE id=$1", [result.eventID]))
    .rows[0];
  const r = proof.record;
  const expected = createHmac("sha256", p.secret)
    .update(
      JSON.stringify([
        "quote-review-v3",
        x.quote.id,
        x.quote.serviceCase,
        x.quote.revision,
        x.body.expectedActorID,
        x.f.manager.id,
        result.eventID,
        event.dedupe,
        event.created_at.toISOString(),
        event.updated_at.toISOString(),
        ["quote-v3", x.quote.id, x.quote.revision, x.quote.contractFingerprint, "approved"],
        "approved",
        false,
        body.reason,
        x.quote.contractFingerprint,
        r.privateIntentDigest,
        r.costDigest,
        [
          x.required.responsibility,
          x.required.priceAdjustment,
          x.required.collection,
          x.required.unknownCost,
        ],
        [
          body.confirmations.responsibility,
          body.confirmations.priceAdjustment,
          body.confirmations.collection,
          body.confirmations.unknownCost,
        ],
      ]),
    )
    .digest("hex");
  assert.equal(r.signature, expected, "independent explicit quote-review-v3 domain/field ordering");
  assert.notDeepEqual(Object.keys(r), [
    "decision",
    "selfReview",
    "reason",
    "publicFingerprint",
    "privateIntentDigest",
    "costDigest",
    "required",
    "confirmed",
    "signature",
  ]);
  const verify = (actor = x.f.actor) =>
    quoteV3Transaction(
      p,
      async (req) => {
        const c = await p.findByID({ collection: "service-cases", id: x.saved.case, req });
        const scope = await quoteCatalogContext(
          p,
          actor,
          {
            expectedActorID: x.f.operator.id,
            caseID: c.id,
            expectedCaseRevision: c.revision,
          },
          req,
        );
        return verifyQuoteV3ReviewProof(p, actor, req, scope, x.quote.id);
      },
      { readOnly: true },
    );
  let stable = await databaseFingerprints(db);
  assert.equal(await verify(), undefined, "ordinary internal consumer receives no private DTO");
  assert.deepEqual(await databaseFingerprints(db), stable);
  await assert.rejects(
    () =>
      db.query("UPDATE service_quote_v3_review_proofs SET record=$1 WHERE id=$2", [r, proof.id]),
    (e: unknown) => (e as { code: string }).code === "23514",
  );
  async function setRecord(record: unknown) {
    await db.query(
      "ALTER TABLE service_quote_v3_review_proofs DISABLE TRIGGER quote_v3_evidence_history",
    );
    try {
      await db.query("UPDATE service_quote_v3_review_proofs SET record=$1 WHERE id=$2", [
        record,
        proof.id,
      ]);
    } finally {
      await db.query(
        "ALTER TABLE service_quote_v3_review_proofs ENABLE TRIGGER quote_v3_evidence_history",
      );
    }
  }
  async function refuses() {
    const poisoned = await databaseFingerprints(db);
    const safe = (e: unknown) => {
      assert.equal((e as { status: number }).status, 503);
      assert.doesNotMatch(String(e), /PRIVATE|cost|成本|unknownCost|completeness/i);
      return true;
    };
    await assert.rejects(verify, safe);
    await assert.rejects(() => quoteV3Action(p, x.manager, body), safe);
    assert.deepEqual(await databaseFingerprints(db), poisoned);
  }
  for (const kind of [
    "reason",
    "whitespace",
    "costDigest",
    "privateIntentDigest",
    "publicFingerprint",
    "required",
    "confirmed",
    "signature",
    "selfReview",
    "decision",
  ] as const) {
    const changed = structuredClone(r);
    if (kind === "reason") changed.reason += " PRIVATE_CHANGED_REASON";
    else if (kind === "whitespace") changed.reason = " " + changed.reason;
    else if (kind === "required") changed.required.responsibility.pop();
    else if (kind === "confirmed") changed.confirmed.unknownCost = [];
    else if (kind === "selfReview") changed.selfReview = true;
    else if (kind === "decision") changed.decision = "rejected";
    else changed[kind] = "0".repeat(64);
    try {
      await setRecord(changed);
      await refuses();
    } finally {
      await setRecord(r);
    }
  }
  async function setAnchors(reviewer: number, reviewEvent: number) {
    await db.query(
      "ALTER TABLE service_quote_v3_review_proofs DISABLE TRIGGER quote_v3_evidence_history",
    );
    try {
      await db.query(
        "UPDATE service_quote_v3_review_proofs SET reviewer_id=$1,review_event_id=$2 WHERE id=$3",
        [reviewer, reviewEvent, proof.id],
      );
    } finally {
      await db.query(
        "ALTER TABLE service_quote_v3_review_proofs ENABLE TRIGGER quote_v3_evidence_history",
      );
    }
  }
  for (const [reviewer, reviewEvent] of [
    [x.f.other.id, result.eventID],
    [x.f.manager.id, x.saved.eventID],
  ]) {
    try {
      await setAnchors(reviewer, reviewEvent);
      await refuses();
    } finally {
      await setAnchors(proof.reviewer_id, proof.review_event_id);
    }
  }
  const cost = (
    await db.query(
      "SELECT id,snapshot FROM service_quote_cost_snapshots WHERE quote_id=$1 AND cost_version_id IS NOT NULL",
      [x.quote.id],
    )
  ).rows[0];
  async function setCost(value: unknown) {
    await db.query(
      "ALTER TABLE service_quote_cost_snapshots DISABLE TRIGGER quote_v3_cost_history",
    );
    try {
      await db.query("UPDATE service_quote_cost_snapshots SET snapshot=$1 WHERE id=$2", [
        value,
        cost.id,
      ]);
    } finally {
      await db.query(
        "ALTER TABLE service_quote_cost_snapshots ENABLE TRIGGER quote_v3_cost_history",
      );
    }
  }
  try {
    const changed = {
      ...cost.snapshot,
      unitCostMinor: cost.snapshot.unitCostMinor + 1,
      lineCostMinor: (cost.snapshot.unitCostMinor + 1) * x.quote.lines[1].quantity,
    };
    await setCost(changed);
    await refuses();
  } finally {
    await setCost(cost.snapshot);
  }
  const link = (
    await db.query(
      "SELECT id,definition FROM service_quote_catalog_links WHERE quote_id=$1 AND definition->>'adjustmentReason' IS NOT NULL",
      [x.quote.id],
    )
  ).rows[0];
  async function setReference(value: unknown) {
    await db.query("ALTER TABLE service_quote_catalog_links DISABLE TRIGGER quote_v3_link_history");
    try {
      await db.query("UPDATE service_quote_catalog_links SET definition=$1 WHERE id=$2", [
        value,
        link.id,
      ]);
    } finally {
      await db.query(
        "ALTER TABLE service_quote_catalog_links ENABLE TRIGGER quote_v3_link_history",
      );
    }
  }
  await assert.rejects(
    () =>
      db.query("UPDATE service_quote_catalog_links SET definition=$1 WHERE id=$2", [
        link.definition,
        link.id,
      ]),
    (e: unknown) => (e as { code: string }).code === "23514",
  );
  try {
    await setReference({
      ...link.definition,
      adjustmentReason: "CHANGED_PRIVATE_ADJUSTMENT_REASON",
    });
    await refuses();
  } finally {
    await setReference(link.definition);
  }
  assert.equal(await verify(), undefined);
  assert.deepEqual(await databaseFingerprints(db), stable);
  const forged = await quoteDecisionFixture(p, false);
  await quoteV3Transaction(p, async (req) => {
    await executeSQL(
      p,
      (await req.transactionID)!,
      sql`SELECT set_config('hua.quote_v3_write','on',true)`,
    );
    await p.db.updateOne({
      collection: "service-quotes",
      id: forged.quote.id,
      req,
      data: {
        reviewStatus: "approved",
        reviewedBy: forged.f.manager.id,
        reviewedAt: new Date().toISOString(),
        reviewReason: null,
      },
    });
  });
  stable = await databaseFingerprints(db);
  await assert.rejects(
    () =>
      quoteV3Transaction(
        p,
        async (req) => {
          const c = await p.findByID({ collection: "service-cases", id: forged.saved.case, req });
          const scope = await quoteCatalogContext(
            p,
            forged.f.actor,
            {
              expectedActorID: forged.f.operator.id,
              caseID: c.id,
              expectedCaseRevision: c.revision,
            },
            req,
          );
          return verifyQuoteV3ReviewProof(p, forged.f.actor, req, scope, forged.quote.id);
        },
        { readOnly: true },
      ),
    { status: 503 },
  );
  assert.deepEqual(await databaseFingerprints(db), stable);
  console.log(
    "PASS B08b approved metadata without actual signed review proof refuses503 with zero writes",
  );
  console.log(
    "PASS B08b HMAC/JSONB order and proof/cost/internal-reason/sets/signature tampering: ordinary void helper and original receipt503, fixtures restored",
  );

  const y = await quoteDecisionFixture(p, false);
  const command = await y.decision();
  stable = await databaseFingerprints(db);
  await quoteV3Transaction(p, async (req) => {
    const scope = await quoteCatalogContext(p, y.manager, command, req, true);
    const material = await prepareQuoteV3Decision(p, y.manager, req, scope, command);
    assert.deepEqual(Object.keys(material).sort(), ["handle", "quote", "updatedAt"]);
    assert.deepEqual(Object.keys(material.handle), []);
    assert.doesNotMatch(
      JSON.stringify(material),
      /costDigest|unknownCost|REVIEW_PRIVATE_RAW_REASON/,
    );
    for (const copied of [null, "handle", { ...material.handle }])
      await assert.rejects(() => writeQuoteV3ReviewProof(p, req, copied, y.saved.eventID), {
        status: 503,
      });
    const other = { ...command, expectedActorID: quoteV3Integer(2147483647)(y.f.actor.id) };
    const ordinary = await quoteCatalogContext(p, y.f.actor, other, req, true);
    await assert.rejects(() => prepareQuoteV3Decision(p, y.f.actor, req, ordinary, other), {
      status: 403,
    });
    await assert.rejects(() => prepareQuoteV3Decision(p, y.manager, req, { ...scope }, command), {
      status: 503,
    });
    await assert.rejects(() => prepareQuoteV3Decision(p, { ...y.manager }, req, scope, command), {
      status: 401,
    });
  });
  assert.deepEqual(await databaseFingerprints(db), stable);
  const original = p.secret;
  try {
    p.secret = "fixture rotated quote review key";
    await assert.rejects(verify, { status: 401 });
    const fresh = await x.f.refresh(x.f.operator);
    const before = await databaseFingerprints(db);
    await assert.rejects(() => verify(fresh), { status: 503 });
    assert.deepEqual(await databaseFingerprints(db), before);
  } finally {
    p.secret = original;
  }
  assert.equal(await verify(), undefined);
  console.log(
    "PASS B08b manager preparation is opaque, copied/primitive handles and forged scope/native actor refuse, ordinary preparation403 and rotated HMAC503 with no writes",
  );

  const find = p.db.findOne.bind(p.db);
  await p.update({
    collection: "staff",
    id: x.f.manager.id,
    user: x.f.admin,
    data: { role: "operations", additionalRoles: [] },
  });
  let privateReads = 0;
  p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
    if (
      [
        "service-quote-v3-receipts",
        "service-quote-v3-review-proofs",
        "service-quote-cost-snapshots",
        "catalog-cost-versions",
      ].includes(args.collection)
    )
      privateReads++;
    return find(args);
  }) as typeof find;
  stable = await databaseFingerprints(db);
  try {
    await assert.rejects(() => quoteV3Action(p, x.manager, body), { status: 401 });
    assert.deepEqual(await databaseFingerprints(db), stable);
    const current = await x.f.refresh(x.f.manager);
    stable = await databaseFingerprints(db);
    await assert.rejects(() => quoteV3Action(p, current, body), { status: 403 });
    await assert.rejects(
      () =>
        quoteV3Transaction(
          p,
          (req) =>
            readQuoteV3Receipt(
              p,
              current,
              JSON.stringify(parseQuoteV3StaffCommand(body, new Date().toISOString())),
              req,
            ),
          { readOnly: true },
        ),
      { status: 403 },
    );
    assert.equal(privateReads, 0);
  } finally {
    p.db.findOne = find;
  }
  assert.deepEqual(await databaseFingerprints(db), stable);
  console.log(
    "PASS B08b lost manager authority rejects original-key recovery before receipt or private material reads",
  );
  const z = await quoteDecisionFixture(p);
  const nativeAdmin = z.f.actors.get(z.f.admin.id)!;
  const selfBody = { ...(await z.decision(nativeAdmin)), selfReview: true };
  await quoteV3Action(p, nativeAdmin, selfBody);
  await p.update({
    collection: "staff",
    id: z.f.admin.id,
    user: z.f.admin,
    data: { role: "manager", additionalRoles: [] },
  });
  privateReads = 0;
  p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
    if (
      [
        "service-quote-v3-receipts",
        "service-quote-v3-review-proofs",
        "service-quote-cost-snapshots",
      ].includes(args.collection)
    )
      privateReads++;
    return find(args);
  }) as typeof find;
  stable = await databaseFingerprints(db);
  try {
    await assert.rejects(() => quoteV3Action(p, nativeAdmin, selfBody), { status: 401 });
    assert.deepEqual(await databaseFingerprints(db), stable);
    const current = await z.f.refresh(z.f.admin);
    stable = await databaseFingerprints(db);
    await assert.rejects(() => quoteV3Action(p, current, selfBody), { status: 403 });
    await assert.rejects(
      () =>
        quoteV3Transaction(
          p,
          (req) =>
            readQuoteV3Receipt(
              p,
              current,
              JSON.stringify(parseQuoteV3StaffCommand(selfBody, new Date().toISOString())),
              req,
            ),
          { readOnly: true },
        ),
      { status: 403 },
    );
    assert.equal(privateReads, 0);
  } finally {
    p.db.findOne = find;
  }
  assert.deepEqual(await databaseFingerprints(db), stable);
  console.log(
    "PASS B08b self-review recovery requires current administrator even if manager remains; formal and direct receipt paths deny before private reads",
  );
}
