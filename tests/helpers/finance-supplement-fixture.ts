import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Payload } from "payload";
import { financeTermsFixture } from "./finance-terms-fixture";
import { financeCommand } from "../../src/server/finance/commands";

export async function supplementFixture(p: Payload, db: pg.Client) {
  const { itemizeConfirmedQuote } = await import("../../src/server/delivery/itemize");
  const g = await financeTermsFixture(p, db);
  const { x, caseID, boss, independent } = g;
  const q = x.quote;
  await itemizeConfirmedQuote(p, g.actor, {
    protocol: "delivery-itemize-v1",
    caseID,
    quoteID: q.id,
    quoteRevision: q.revision,
    contractFingerprint: q.contractFingerprint,
    expectedActorID: g.actor.id,
    expectedCaseRevision: await g.revision(),
    operationKey: randomUUID(),
  });
  const terms = {
    protocol: "finance-terms-v1",
    caseID,
    quoteID: q.id,
    quoteRevision: q.revision,
    contractFingerprint: q.contractFingerprint,
    effectiveFingerprint: q.contractFingerprint,
    currency: q.currency,
    totalMinor: q.totalMinor,
    lines: g.lines.map(({ clientLineKey, ...line }, i) => {
      assert.equal(clientLineKey, x.body.quote.lines[i].clientLineKey);
      return { ...line, sourceVersion: q.revision, lineId: q.lines[i].lineId };
    }),
  };
  const base = { protocol: "finance-v1", caseID, expectedCaseRevision: await g.revision() };
  const proposal = await financeCommand(p, boss, {
    ...base,
    action: "submit-terms",
    expectedActorID: boss.id,
    objectID: null,
    expectedRevision: 0,
    operationKey: randomUUID(),
    previousVersion: 0,
    expiresAt: x.f.at(1),
    terms,
  });
  const t = (await db.query("SELECT * FROM finance_terms WHERE id=$1", [proposal.objectID]))
    .rows[0];
  await financeCommand(p, independent, {
    ...base,
    action: "approve-terms",
    expectedActorID: independent.id,
    operationKey: randomUUID(),
    objectID: t.id,
    expectedRevision: t.version,
    termsVersion: t.version,
    termsDigest: t.terms_digest,
    effectiveFingerprint: q.contractFingerprint,
    jointDigest: t.joint_digest,
  });
  return { g, t, base };
}
