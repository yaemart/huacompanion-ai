import assert from "node:assert/strict";
import { randomUUID, createHash } from "node:crypto";
import type { Payload } from "payload";
import type pg from "pg";
import { sql } from "@payloadcms/db-postgres";
import { holdFixture } from "./finance-refund-holds";
import { financeStorage } from "../../src/server/finance/storage";
import { refundCommand } from "../../src/server/finance/commands";
import { digestOutflow } from "../../src/lib/finance/digest";
import { parseOutflow } from "../../src/lib/finance/outflow-protocol";

export async function attemptFixture(
  p: Payload,
  db: pg.Client,
  mode:
    "commission" | "direct" | "reduce" | "hundred" | "single" | "amended" | "working" = "single",
) {
  const f = await holdFixture(p, db, mode);
  const { a, proposer, approver } = f;
  const offset = mode === "direct" ? 1 : 0;
  const executor = Number(proposer.user.id);
  const reviewer = Number(approver.user.id);
  await a.grant(executor, "record-outflow", 5 + offset);
  await a.grant(executor, "mark-outflow-unknown", 6 + offset);
  await a.grant(executor, "verify-outflow", 7 + offset);
  const revokeStart = await a.grant(executor, "start-outflow", 8 + offset);
  await a.grant(reviewer, "verify-outflow", 2);
  await a.grant(reviewer, "fail-outflow", 3);
  const execute = (cmd: unknown) => refundCommand(p, proposer, cmd);
  const review = (cmd: unknown) => refundCommand(p, approver, cmd);
  const prepareAttempt = async (left: number, right: number, surplus = false) => {
    const batch = await f.prepare(left, right, surplus);
    const part = async (i: number) => {
      const { hold, objectID } = await batch.cancel(i);
      const attemptKey = randomUUID();
      const common = { ...f.base, hold, attemptKey, objectID };
      const command = (action: string, expectedRevision: number, expectedActorID = executor) => ({
        ...common,
        operationKey: randomUUID(),
        expectedActorID,
        action,
        expectedRevision,
      });
      const start = (rev: number) => command("start-outflow", rev);
      const unknown = (rev: number) => ({
        ...command("mark-outflow-unknown", rev),
        reason: "Awaiting bank confirmation",
      });
      const evidence = async (
        rev: number,
        options: {
          ref?: string;
          account?: number;
          at?: string;
          failed?: boolean;
          patch?: object;
        } = {},
      ) => {
        const external = {
          channel: "fixture-bank",
          merchantAccountID: options.account ?? (mode === "direct" ? 12 : 7),
          occurredAt: options.at ?? new Date().toISOString(),
          amountMinor: hold.amountMinor,
          currency: hold.currency,
          reference: options.ref ?? randomUUID().replaceAll("-", ""),
        };
        const settlement = {
          ...external,
          attemptKey,
          hold,
          payee: mode === "direct" ? a.plan.lines[1].payee : { kind: "company" },
          direction: "outbound",
          outcome: options.failed ? "not-executed" : "settled",
          ...options.patch,
        };
        const reference = randomUUID();
        const contentDigest = createHash("sha256")
          .update(JSON.stringify([reference, settlement]))
          .digest("hex");
        const proof = { source: mode === "direct" ? "provider" : "bank", reference, contentDigest };
        await financeStorage(p, false, async ({ query }) => {
          await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,source,content_digest,settlement)
       VALUES(${reference},${f.base.caseID},${proof.source},${contentDigest},${JSON.stringify(settlement)}::jsonb)`);
        });
        const record = { ...command("record-outflow", rev), ...external, evidence: proof };
        const verify = {
          ...command("verify-outflow", rev + 1, reviewer),
          ...external,
          evidence: proof,
          recordDigest: digestOutflow(parseOutflow(record)),
        };
        const fail = {
          ...command("fail-outflow", rev, reviewer),
          reason: "Bank confirmed no execution",
          evidence: proof,
        };
        return { record, verify, fail };
      };
      return { start, unknown, evidence, attemptKey, hold, objectID };
    };
    return { ...batch, part };
  };
  const approve = async (left: number, right: number, surplus = false) => {
    const batch = await prepareAttempt(left, right, surplus);
    await batch.send();
    return batch;
  };
  const check = async (H: number, R = 15000) => {
    const state = await f.state();
    assert.deepEqual([state.installments[0].H, state.installments[0].R], [BigInt(H), BigInt(R)]);
    assert.equal(
      state.payments.reduce((s, p) => s + p.unallocated, 0n),
      10000n,
    );
  };
  return { ...f, execute, review, approve, prepareAttempt, check, revokeStart, executor, reviewer };
}
