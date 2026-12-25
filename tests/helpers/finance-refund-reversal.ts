import { randomUUID, createHash } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import type pg from "pg";
import { financeStorage } from "../../src/server/finance/storage";
import { previewRefund } from "../../src/server/finance/commands";
import { digestOutflow } from "../../src/lib/finance/digest";
import { parseOutflow } from "../../src/lib/finance/outflow-protocol";
import type { attemptFixture } from "./finance-refund-attempts";

type Fixture = Awaited<ReturnType<typeof attemptFixture>>;
type Part = Awaited<ReturnType<Awaited<ReturnType<Fixture["approve"]>>["part"]>>;

export async function recoveryFixture(p: Payload, db: pg.Client, f: Fixture, part: Part) {
  const { executor, reviewer, base, a } = f;
  const { hold, attemptKey, objectID } = part;
  await a.grant(executor, "request-outflow-reversal", 9);
  const revoke = await a.grant(reviewer, "review-outflow-reversal", 4);
  const originalEventID = Number(
    (
      await db.query("SELECT event_id FROM finance_outflow_transactions WHERE attempt_key=$1", [
        attemptKey,
      ])
    ).rows[0].event_id,
  );
  const proof = async (patch: object = {}, revision = 7) => {
    const sourceKey = randomUUID();
    const { amountMinor, currency } = hold;
    const settlement = {
      channel: "fixture-bank",
      merchantAccountID: 7,
      reference: randomUUID().replaceAll("-", ""),
      occurredAt: new Date().toISOString(),
      amountMinor,
      currency,
      attemptKey,
      hold,
      payee: { kind: "company" },
      direction: "inbound",
      outcome: "recovered",
      originalEventID,
      sourceKey,
      ...patch,
    };
    const reference = randomUUID();
    const contentDigest = createHash("sha256")
      .update(JSON.stringify([reference, settlement]))
      .digest("hex");
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,source,content_digest,settlement)
    VALUES(${reference},${base.caseID},'bank',${contentDigest},${JSON.stringify(settlement)}::jsonb)`);
    });
    const request = {
      ...base,
      objectID,
      expectedRevision: revision,
      operationKey: randomUUID(),
      action: "request-outflow-reversal",
      expectedActorID: executor,
      originalEventID,
      sourceKey,
      amountMinor,
      currency,
      reason: "Returned by the original payer",
      impactDigest: base.termsDigest,
      evidence: { reference, contentDigest, source: "bank" },
    };
    request.impactDigest = await previewRefund(p, f.proposer, request);
    const review = {
      ...request,
      expectedActorID: reviewer,
      expectedRevision: revision + 1,
      operationKey: randomUUID(),
      action: "review-outflow-reversal",
      decision: "approve",
      requestDigest: digestOutflow(parseOutflow(request)),
    };
    return { request, review, settlement };
  };
  return { revoke, proof, originalEventID };
}
