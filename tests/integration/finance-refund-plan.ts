import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import pg from "pg";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { financePreflight } from "../helpers/finance-preflight.mjs";
import type { FinancePrincipal } from "../../src/server/finance/commands";

await financePreflight();
assert.equal(process.env.HUA_FINANCE_PURPOSE, "finance-refund-plan");
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  const { getPayload } = await import("payload");
  const p = await getPayload({ config: (await import("../../src/payload.config")).default });
  try {
    const { accessFixture } = await import("../helpers/finance-outflow-access");
    const { refundCommand, previewRefund } = await import("../../src/server/finance/commands");
    const { customerOverview } = await import("../../src/server/finance/customer-overview");
    const { decisionSeal } = await import("../../src/server/delivery/decision-transaction");
    const { digestOutflow } = await import("../../src/lib/finance/digest");
    const { parseOutflow } = await import("../../src/lib/finance/outflow-protocol");
    const { financeStorage } = await import("../../src/server/finance/storage");
    const { readBalances } = await import("../../src/server/finance/balances");
    const { a, base, customer, expectedCustomerID, fresh, proposal, customerGrant, pay } =
      await accessFixture(p, db);
    const { caseID, independent, actor, principal, denied, x } = a.f;
    const staff = { kind: "staff" as const, user: independent };
    const owner = { kind: "staff" as const, user: actor };
    const viewGrant = await customerGrant("view-funds", 0);
    await customerGrant("request-refund", 1);
    await customerGrant("agree-refund", 2);
    await a.grant(Number(actor.id), "request-refund-for-case", 1);
    await a.grant(Number(independent.id), "propose-refund", 3);
    const reviewer = (await a.f.make(randomUUID())).user;
    await a.grant(Number(reviewer.id), "reject-refund", 1);
    const send = (who: FinancePrincipal, cmd: object, proof?: unknown) =>
      refundCommand(p, who, cmd, proof);
    const prepare = async <T extends object>(who: FinancePrincipal, cmd: T) => ({
      ...cmd,
      basisDigest: await previewRefund(p, who, cmd),
    });
    const overview = async () =>
      (await customerOverview(p, principal, caseID, expectedCustomerID)).refunds!;
    const count = async () =>
      (await db.query("SELECT count(*)::int n FROM finance_outflows")).rows[0].n;
    const noHold = () =>
      financeStorage(p, true, async (ctx) => {
        const state = await readBalances(ctx, caseID);
        assert.equal(state.status, "known");
        assert.ok(state.installments.every((i) => i.H === 0n && i.R === 0n));
      });
    const request = await prepare(customer, {
      ...base,
      ...fresh,
      action: "request-refund",
      expectedCustomerID,
      operationKey: randomUUID(),
    });
    const { allocationRace } = await import("../helpers/finance-allocate-fixture");
    const race = allocationRace(p);
    const tables = [
      "finance_events",
      "finance_receipts",
      "finance_outflows",
      "finance_refund_rights",
      "finance_outflow_sources",
      "finance_refunds",
      "finance_refund_parts",
    ];
    const snapshot = async () =>
      Promise.all(
        tables.map(
          async (table) => (await db.query("SELECT count(*) FROM " + table)).rows[0].count,
        ),
      );
    const initial = await snapshot();
    await db.query(
      "ALTER TABLE finance_receipts ADD CONSTRAINT injected_refund_failure CHECK(false) NOT VALID",
    );
    try {
      await denied(() => send(customer, request), 503);
    } finally {
      await db.query("ALTER TABLE finance_receipts DROP CONSTRAINT injected_refund_failure");
    }
    assert.deepEqual(await snapshot(), initial);
    const [first, second] = await race(
      () => send(customer, request),
      () => send(customer, request),
    );
    assert.ok("value" in first && "value" in second);
    assert.deepEqual(first.value, second.value);
    const receipt = first.value;
    console.log("PASS refund full rollback and two-connection same-key recovery");
    assert.deepEqual(receipt, {
      action: request.action,
      operationKey: request.operationKey,
      resultCode: "recorded",
    });
    assert.deepEqual(await send(customer, request), receipt);
    await denied(() => send(customer, { ...request, reason: "different" }));
    await denied(() => send(customer, { ...request, operationKey: randomUUID() }));
    assert.equal(await count(), 1);
    await noHold();
    const objectID = (
      await db.query("SELECT object_id FROM finance_receipts WHERE operation_key=$1", [
        request.operationKey,
      ])
    ).rows[0].object_id;
    const fields = {
      ...base,
      ...proposal,
      action: "propose-refund",
      expectedActorID: independent.id,
      objectID,
      expectedRevision: 1,
      operationKey: randomUUID(),
    };
    const seal = (
      cmd: object,
      reason = "cancellation",
      pending: string | null = null,
      retained = 20,
    ) => {
      const assessment = {
        reason,
        communication: "Private communication",
        pending,
        items: [
          {
            origin: fresh.entries[0].lineId,
            retainedMinor: retained,
            refundableFeeMinor: 5,
            nonRefundableFeeMinor: 10,
            evidenceRef: randomUUID(),
          },
        ],
      };
      return {
        assessment,
        signature: decisionSeal(p, "refund-assessment-v1", [
          digestOutflow(parseOutflow(cmd)),
          assessment,
        ]),
      };
    };
    const offer = await prepare(staff, fields);
    const proof = seal(offer);
    assert.equal((await overview())[0].destinations[0].route, "pending");
    await denied(() => send(staff, offer), 400);
    const redirected = await prepare(staff, {
      ...fields,
      entries: [{ ...fields.entries[0], destinationRef: randomUUID() }],
    });
    await denied(() => send(staff, redirected, proof), 403);
    await denied(() => send(staff, offer, { ...proof, signature: "0".repeat(64) }), 403);
    await denied(() => send(staff, offer, seal(offer, "cancellation", null, 80)));
    await send(staff, offer, proof);
    await send(staff, offer, proof);
    await denied(() => send(staff, offer, seal(offer, "late")));
    const view = (await overview())[0];
    assert.equal(view.status, "proposed");
    assert.equal(view.lines[0].limitMinor, "70");
    assert.equal(view.lines[0].retainedMinor, 20);
    assert.equal(view.lines[0].refundableFeeMinor, 5);
    assert.equal(view.lines[0].nonRefundableFeeMinor, 10);
    assert.doesNotMatch(
      JSON.stringify(view),
      /Private|evidenceRef|paymentKey|destinationRef|staffID|payerRef|cost|actorID|personID|supplierPrice/,
    );
    const agree = {
      ...base,
      ...proposal,
      basisDigest: offer.basisDigest,
      expectedCustomerID,
      action: "agree-refund",
      objectID,
      expectedRevision: 2,
      agree: true,
      planDigest: view.planDigest,
      operationKey: randomUUID(),
    };
    await denied(() => send(customer, { ...agree, agree: false }), 400);
    for (const change of [
      { amountMinor: 29 },
      { destinationRef: randomUUID() },
      { lineRevision: 99 },
      { balanceRevision: 7 },
    ]) {
      await denied(() =>
        send(customer, { ...agree, entries: [{ ...agree.entries[0], ...change }] }),
      );
    }
    for (const patch of [
      { planVersion: 9 },
      { planDigest: "a".repeat(64) },
      { effectiveFingerprint: "a".repeat(64) },
      { refundTermsVersion: 2 },
      { expiresAt: x.f.at(1) },
    ])
      await denied(() => send(customer, { ...agree, ...patch }));
    await denied(() => send(staff, agree), 403);
    const adapter = p.db as unknown as PostgresAdapter;
    const transaction = adapter.drizzle.transaction.bind(adapter.drizzle);
    let committed = false;
    adapter.drizzle.transaction = (async (fn, options) => {
      if (committed && options?.accessMode === "read only") throw Error("Verification unavailable");
      const value = await transaction(fn as never, options);
      if (options?.accessMode === "read write") {
        committed = true;
        throw Error("Lost acknowledgement");
      }
      return value;
    }) as typeof transaction;
    try {
      await assert.rejects(send(customer, agree), { status: 503, outcome: "commit-unknown" });
    } finally {
      adapter.drizzle.transaction = transaction;
    }
    const accepted = await send(customer, agree);
    assert.equal(await count(), 3);
    assert.deepEqual(accepted, {
      action: "agree-refund",
      operationKey: agree.operationKey,
      resultCode: "recorded",
    });
    assert.equal((await overview())[0].status, "agreed");
    await noHold();
    console.log(
      "PASS refund customer request, signed deductions and route, minimal receipt, exact consent, H=0",
    );
    const change = async (
      revision: number,
      version: number,
      reason: string,
      pending: string | null = null,
      round = 1,
      expiresAt = x.f.at(2),
    ) => {
      const cmd = await prepare(staff, {
        ...fields,
        operationKey: randomUUID(),
        expectedRevision: revision,
        aftercareRevision: round,
        planVersion: version,
        expiresAt,
      });
      await send(staff, cmd, seal(cmd, reason, pending));
      return {
        ...agree,
        operationKey: randomUUID(),
        aftercareRevision: round,
        expectedRevision: revision + 1,
        expiresAt,
        planVersion: version,
        basisDigest: cmd.basisDigest,
        planDigest: (await overview())[0].planDigest,
      };
    };
    const pending = await change(3, 2, "late", "Dispute pending");
    await denied(() => send(customer, pending));
    await denied(() => send(customer, { ...agree, operationKey: randomUUID() }));
    assert.deepEqual(await send(customer, agree), accepted);
    const { retainedSupplement } = await import("../helpers/finance-refund-plan");
    await retainedSupplement(p, db);
    const replacement = await change(4, 3, "reschedule");
    const priorConsent = await send(customer, replacement);
    assert.equal((await overview())[0].status, "agreed");
    const reject = {
      ...replacement,
      action: "reject-refund",
      expectedRevision: 6,
      reason: "Customer declined, reopen on evidence",
      operationKey: randomUUID(),
      expectedActorID: reviewer.id,
    };
    const { agree: unused, expectedCustomerID: unusedID, ...rejection } = reject;
    assert.ok(unused && unusedID);
    await send({ kind: "staff", user: reviewer }, rejection);
    assert.deepEqual(await send(customer, replacement), priorConsent);
    await denied(() =>
      send(customer, { ...replacement, operationKey: randomUUID(), expectedRevision: 7 }),
    );
    await noHold();
    assert.equal((await overview())[0].status, "rejected");
    const expiry = new Date(Date.now() + 4000).toISOString();
    const reopened = await change(7, 4, "provider-exit", null, 2, expiry);
    await db.query(
      "SELECT pg_sleep(greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())))",
      [expiry],
    );
    await denied(() => send(customer, reopened));
    assert.equal((await overview())[0].status, "expired");
    const repeat = await prepare(owner, {
      ...base,
      ...fresh,
      expectedActorID: actor.id,
      action: "request-refund-for-case",
      aftercareKey: randomUUID(),
      operationKey: randomUUID(),
    });
    for (const first of ["owner", "customer"]) {
      const sameKey = randomUUID();
      const byOwner = await prepare(owner, {
        ...repeat,
        aftercareKey: sameKey,
        operationKey: randomUUID(),
      });
      const byCustomer = await prepare(customer, {
        ...request,
        aftercareKey: sameKey,
        operationKey: randomUUID(),
      });
      const left = () => send(owner, byOwner);
      const right = () => send(customer, byCustomer);
      const [winner, loser] = first === "owner" ? await race(left, right) : await race(right, left);
      assert.ok("value" in winner && "error" in loser);
      assert.ok(loser.error instanceof Error && Reflect.get(loser.error, "status") === 409);
    }
    console.log("PASS refund same aftercare in both lock orders, single stable right");
    assert.equal(
      (await db.query("SELECT count(*)::int n FROM finance_refund_rights")).rows[0].n,
      1,
    );
    const { financeTermsFixture } = await import("../helpers/finance-terms-fixture");
    const other = await financeTermsFixture(p, db);
    const third = await pay(other.body.expectedCustomerID);
    await denied(
      () =>
        send(customer, {
          ...request,
          operationKey: randomUUID(),
          aftercareKey: randomUUID(),
          entries: third.approval.entries,
        }),
      404,
    );
    await noHold();
    const { financeCommand, readOutflowReceipt } =
      await import("../../src/server/finance/commands");
    await financeCommand(p, a.f.boss, {
      protocol: "finance-v1",
      action: "revoke-customer",
      expectedActorID: a.f.boss.id,
      caseID,
      expectedCaseRevision: await a.f.revision(),
      operationKey: randomUUID(),
      targetCustomerID: expectedCustomerID,
      grantRevision: 3,
      grantID: viewGrant.objectID,
      reason: "Fictional withdrawal",
    });
    await denied(() => readOutflowReceipt(p, customer, agree.operationKey), 404);
    await denied(() => send(customer, request), 404);
    assert.equal(await overview(), undefined);
    console.log("PASS refund commit-unknown recovered once, view withdrawal hides history");
    const { partialRefund, splitRefund } = await import("../helpers/finance-refund-plan");
    await splitRefund(p, db);
    await partialRefund(p, db);
    console.log(
      "PASS refund replacement, dispute, rejection, reopening, expiry, stable right, third-party payer",
    );
  } finally {
    await p.destroy();
  }
} finally {
  await db.end();
}
process.exit(0);
