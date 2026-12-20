import { createHash, randomUUID } from "node:crypto";
import type pg from "pg";
import type { Payload } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { parseFinance } from "../../src/lib/finance/protocol";
import { digestCommand } from "../../src/lib/finance/digest";
import type { CrmActor } from "../../src/server/crm/access";
import type { Request } from "../../src/server/finance/adjustment-receipts";
import { financeCommand } from "../../src/server/finance/commands";
import { correctionImpact } from "../../src/server/finance/correction-scope";
import { financeStorage } from "../../src/server/finance/storage";
import { readBalances } from "../../src/server/finance/balances";
import type { allocationFixture } from "./finance-allocate-fixture";

type Case = Awaited<ReturnType<typeof allocationFixture>>;
type Payment = { objectID: number; revision: number };

export function correctionFixture(p: Payload, db: pg.Client, a: Case, b: Case) {
  const { f } = a;
  const applicant = f.independent;
  const reviewer = b.f.independent;
  const send = (cmd: unknown, user = applicant) => financeCommand(p, user, cmd);
  const balances = (c: Case) =>
    financeStorage(p, true, (ctx) => readBalances(ctx, c.f.caseID, c.termsID));
  const grant = async (
    user: CrmActor,
    c: Case,
    capability: string,
    period?: { startsAt: string; expiresAt: string },
  ) => {
    const { rows } = await db.query(
      "SELECT person_id,id FROM finance_staff_bindings WHERE staff_id=$1",
      [user.id],
    );
    const version = async () =>
      Number(
        (
          await db.query(
            "SELECT coalesce(max(revision),0) AS n FROM finance_grants WHERE binding_id=$1",
            [rows[0].id],
          )
        ).rows[0].n,
      );
    const actor = {
      protocol: "finance-v1",
      expectedActorID: f.boss.id,
      targetStaffID: user.id,
      personID: rows[0].person_id,
    };
    const saved = await send(
      {
        ...actor,
        action: "grant-staff",
        operationKey: randomUUID(),
        grantRevision: await version(),
        teamID: f.x.f.team.id,
        scopeCaseID: c.f.caseID,
        capability,
        payee: { kind: "company" },
        startsAt: f.x.f.at(-1),
        expiresAt: f.x.f.at(3),
        ...period,
      },
      f.boss,
    );
    return async () =>
      send(
        {
          ...actor,
          action: "revoke-staff",
          operationKey: randomUUID(),
          grantRevision: await version(),
          grantID: saved.objectID,
          reason: "Fictional changed authority",
        },
        f.boss,
      );
  };
  const proof = async (c: Case, settlement: unknown) => {
    const reference = randomUUID();
    const contentDigest = createHash("sha256")
      .update(JSON.stringify([reference, settlement]))
      .digest("hex");
    await financeStorage(p, false, async ({ query }) => {
      await query(sql`INSERT INTO finance_payment_evidence(reference,case_id,source,content_digest,settlement)
 VALUES(${reference},${c.f.caseID},'bank',${contentDigest},${JSON.stringify(settlement)}::jsonb)`);
    });
    return { source: "bank" as const, reference, contentDigest };
  };
  const request = async (
    c: Case,
    payment: Payment,
    action: Case | number | "amend",
    wrong: Record<string, unknown> = {},
  ) => {
    const target = typeof action === "object" ? action : c;
    const { rows } = await db.query(
      `SELECT r.event_id,e.settlement,b.customer_id FROM finance_payment_roots t JOIN finance_payment_reviews r ON r.payment_id=t.payment_id
 JOIN finance_payment_evidence e ON e.reference=t.evidence JOIN finance_term_bindings b ON b.terms_id=$2 WHERE t.payment_id=$1`,
      [payment.objectID, target.termsID],
    );
    const { event_id: originalEventID, settlement, customer_id: customerID } = rows[0];
    const change: Request["change"] =
      typeof action === "number"
        ? { kind: "reverse", currency: "CNY", amountMinor: action }
        : action === "amend"
          ? { kind: "amend-evidence", replacement: await proof(c, settlement) }
          : {
              kind: "reassign",
              targetCaseID: target.f.caseID,
              expectedTargetCaseRevision: await target.f.revision(),
            };
    const evidence = await proof(target, {
      originalEventID,
      customerID,
      transaction: { ...settlement, ...wrong },
      change,
    });
    const cmd = parseFinance({
      protocol: "finance-v1",
      action: "request-correction",
      caseID: c.f.caseID,
      expectedCaseRevision: await c.f.revision(),
      expectedActorID: applicant.id,
      operationKey: randomUUID(),
      objectID: payment.objectID,
      expectedRevision: payment.revision,
      reason: "Fictional independent correction",
      impactDigest: "0".repeat(64),
      originalEventID,
      evidence,
      change,
    });
    if (cmd.action !== "request-correction") throw Error("Invalid test request");
    cmd.impactDigest = await financeStorage(p, true, (ctx) =>
      correctionImpact(ctx, applicant, cmd),
    );
    return cmd;
  };
  const decision = (req: Request, choice: "approve" | "reject" = "approve", user = reviewer) => ({
    protocol: "finance-v1",
    action: "review-correction",
    caseID: req.caseID,
    expectedCaseRevision: req.expectedCaseRevision,
    expectedActorID: user.id,
    objectID: req.objectID,
    operationKey: randomUUID(),
    expectedRevision: req.expectedRevision + 1,
    requestDigest: digestCommand(req),
    decision: choice,
    reason: "Fictional decision",
  });
  const review = (req: Request, choice: "approve" | "reject" = "approve") =>
    send(decision(req, choice), reviewer);
  return { send, balances, grant, request, decision, review, applicant, reviewer };
}
