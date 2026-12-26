import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { outflowTables } from "../../src/migrations/20261223_210000_finance_outflows";
import { downgradeOutflows } from "./finance-storage-fixture";

// Raw constraint probes on the preflight-owned disposable PG15 database only.
export async function verifyOutflowConstraints(
  db: pg.Client,
  run: string,
  read: () => Promise<boolean>,
) {
  const {
    rows: [source],
  } = await db.query(`SELECT b.terms_id,b.case_id,b.root_id,b.id AS batch_id,
 a.source_detail_id,a.line_id,r.currency,(SELECT id FROM staff ORDER BY id LIMIT 1) AS staff
 FROM finance_allocation_batches b JOIN finance_allocations a ON a.batch_id=b.id
 JOIN finance_payment_roots r ON r.id=b.root_id ORDER BY b.id LIMIT 1`);
  assert.ok(source);
  const { case_id: caseID, terms_id: termsID, staff, currency } = source;
  const beneficiary = randomUUID();
  const digest = "a".repeat(64);
  async function journal(action: string, wrongKey = false, scope = { caseID, termsID }) {
    const operationKey = randomUUID();
    const event = (
      await db.query(
        `INSERT INTO finance_events
 (actor_kind,actor_id,staff_id,operation_key,action,input_digest,fact_digest)
 VALUES('staff',$1,$1,$2,$3,$4,$4) RETURNING id`,
        [staff, operationKey, action, digest],
      )
    ).rows[0].id;
    await db.query(
      `INSERT INTO finance_receipts
 (event_id,actor_kind,actor_id,operation_key,action,input_digest,fact_digest,object_id,revision,result_code,signature)
 SELECT id,actor_kind,actor_id,operation_key,action,input_digest,fact_digest,1,1,'recorded',$2 FROM finance_events WHERE id=$1`,
      [event, digest],
    );
    await db.query(
      `INSERT INTO finance_outflows(event_id,action,case_id,terms_id,object_key,revision,command)
 VALUES($1,$2,$3,$4,$5,1,$6)`,
      [
        event,
        action,
        scope.caseID,
        scope.termsID,
        randomUUID(),
        {
          protocol: "finance-outflow-v1",
          operationKey: wrongKey ? randomUUID() : operationKey,
          caseID: scope.caseID,
          action,
          expectedActorID: staff,
        },
      ],
    );
    return event;
  }
  async function settlement(
    amount: number,
    part: number | null,
    other = false,
    wrongKey = false,
    approved = false,
  ) {
    const original = await journal("propose-payable", wrongKey);
    const payable = (
      await db.query(
        `INSERT INTO finance_payables
 (event_id,case_id,source_key,beneficiary,contract_version,kind,due_at,currency,amount_minor)
 VALUES($1,$2,$3,$4,1,'commission',now(),$5,100) RETURNING payable_id`,
        [original, caseID, randomUUID(), beneficiary, currency],
      )
    ).rows[0].payable_id;
    const event = await journal(approved ? "approve-settlement" : "propose-settlement");
    await db.query(
      `INSERT INTO finance_settlements(event_id,case_id,beneficiary,destination_ref,currency,amount_minor)
 VALUES($1,$2,$3,$4,$5,$6)`,
      [event, caseID, other ? randomUUID() : beneficiary, randomUUID(), currency, amount],
    );
    if (part !== null)
      await db.query(
        `INSERT INTO finance_settlement_allocations
 (event_id,case_id,beneficiary,currency,amount_minor,payable_id,allocation_revision)
 VALUES($1,$2,$3,$4,$5,$6,1)`,
        [event, caseID, beneficiary, currency, part, payable],
      );
    return { event, original };
  }
  async function refund(
    part: number,
    wrongRoot = false,
    surplusRoot: number | null = null,
    surplus = false,
  ) {
    const event = await journal("request-refund-for-case");
    const right = randomUUID();
    const key = randomUUID();
    await db.query(
      `INSERT INTO finance_refund_rights(event_id,case_id,right_key,origin_line,matter_key,currency,surplus_root_id)
 VALUES($1,$2,$3,$4,$5,$6,$7)`,
      [
        event,
        caseID,
        right,
        surplusRoot ? null : source.line_id,
        randomUUID(),
        currency,
        surplusRoot,
      ],
    );
    await db.query(
      `INSERT INTO finance_outflow_sources(event_id,case_id,source_key,root_id,currency,detail_id,batch_id,surplus)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,
      [
        event,
        caseID,
        key,
        wrongRoot ? -1 : source.root_id,
        currency,
        surplus ? null : source.source_detail_id,
        surplus ? null : source.batch_id,
        surplus,
      ],
    );
    await db.query(
      `INSERT INTO finance_refunds(event_id,case_id,aftercare_key,basis_digest,currency,amount_minor)
 VALUES($1,$2,$3,$4,$5,100)`,
      [event, caseID, randomUUID(), digest, currency],
    );
    await db.query(
      `INSERT INTO finance_refund_parts(event_id,case_id,currency,amount_minor,right_key,source_key,source_revision,destination_ref)
 VALUES($1,$2,$3,$4,$5,$6,1,$7)`,
      [event, caseID, currency, part, right, key, randomUUID()],
    );
  }
  async function probe(work: () => Promise<unknown>, commit = false) {
    await db.query("BEGIN");
    try {
      for (const id of [726271, 726281, 726283, 726272])
        await db.query("SELECT pg_advisory_xact_lock($1)", [id]);
      await db.query("SELECT pg_advisory_xact_lock_shared(726286)");
      await db.query(
        `SELECT set_config('hua.finance_run',$1,true),set_config('hua.delivery_run',$1,true),
 set_config('hua.finance_ledger','2',true)`,
        [run],
      );
      await work();
      await db.query("SET CONSTRAINTS ALL IMMEDIATE");
      await db.query(commit ? "COMMIT" : "ROLLBACK");
    } catch (error) {
      await db.query("ROLLBACK");
      throw error;
    }
  }
  async function attempt(kind: "self" | "proposal" | "approved" | "duplicate" | "currency") {
    const approved =
      kind === "self" ? null : await settlement(100, 100, false, false, kind !== "proposal");
    const event = await journal("start-outflow");
    const insert = () =>
      db.query(
        `INSERT INTO finance_outflow_attempts
      (event_id,case_id,attempt_key,hold_key,approval_id,currency,amount_minor)
      VALUES($1,$2,$3,$4,$5,$6,100)`,
        [
          event,
          caseID,
          randomUUID(),
          randomUUID(),
          approved?.event ?? event,
          kind === "currency" ? (currency === "USD" ? "CNY" : "USD") : currency,
        ],
      );
    await insert();
    if (kind === "duplicate") await insert();
  }
  const duplicatePayable = async () => {
    const { original } = await settlement(100, 100);
    await db.query(
      `INSERT INTO finance_payables
      (event_id,case_id,source_key,beneficiary,contract_version,kind,due_at,currency,amount_minor)
      VALUES($1,$2,$3,$4,1,'commission',now(),$5,100)`,
      [original, caseID, randomUUID(), beneficiary, currency],
    );
  };
  async function wrongOwner() {
    const other = (
      await db.query("SELECT id,case_id FROM finance_terms WHERE case_id<>$1 LIMIT 1", [caseID])
    ).rows[0];
    assert.ok(other);
    const event = await journal("request-refund-for-case", false, {
      caseID: other.case_id,
      termsID: other.id,
    });
    await db.query(
      `INSERT INTO finance_refund_rights(event_id,case_id,right_key,surplus_root_id,matter_key,currency)
      VALUES($1,$2,$3,$4,$5,$6)`,
      [event, other.case_id, randomUUID(), source.root_id, randomUUID(), currency],
    );
    assert.fail("Cross-case right accepted");
  }
  await assert.rejects(probe(wrongOwner), /Wrong surplus owner/);
  const codes: Record<string, string> = {};
  async function expectBlocked(name: string, work: () => Promise<unknown>) {
    try {
      await probe(work);
      codes[name] = "accepted";
    } catch (error) {
      codes[name] = (error as { code: string }).code;
    }
  }
  for (const kind of ["self", "proposal", "duplicate", "currency"] as const)
    await expectBlocked(kind, () => attempt(kind));
  await expectBlocked("payable", duplicatePayable);
  await expectBlocked("mixed", () => refund(100, false, source.root_id));
  assert.deepEqual(codes, {
    self: "23514",
    proposal: "23514",
    duplicate: "23505",
    currency: "23514",
    payable: "23505",
    mixed: "23514",
  });
  await probe(() => attempt("approved"));
  await probe(() => refund(100, false, source.root_id, true));
  for (const work of [
    () => settlement(0, 0),
    () => settlement(100, null),
    () => settlement(100, 99),
    () => settlement(100, 100, false, true),
    () => refund(99),
    () => journal("request-refund"),
    () => journal("start-outflow"),
  ])
    await assert.rejects(probe(work), { code: "23514" });
  await assert.rejects(
    probe(() => settlement(100, 100, true)),
    { code: "23503" },
  );
  await assert.rejects(
    probe(() => refund(100, true)),
    { code: "23503" },
  );
  await assert.rejects(
    probe(async () => {
      const event = await journal("verify-remittance-return");
      await db.query(
        `INSERT INTO finance_outflow_transactions(event_id,case_id,currency,amount_minor,
 channel,merchant_account_id,direction,normalized,normalization_version,evidence)
 SELECT $1,$2,currency,amount_minor,channel,merchant_account_id,direction,normalized,normalization_version,evidence
 FROM finance_payment_roots WHERE id=$3`,
        [event, caseID, source.root_id],
      );
    }),
    { code: "23505" },
  );
  assert.equal(await read(), true);
  await probe(async () => {
    await settlement(100, 100);
    await refund(100);
  }, true);
  await assert.rejects(read(), { status: 503 });
  for (const statement of [
    "UPDATE finance_payables SET amount_minor=2",
    "DELETE FROM finance_refunds",
    "TRUNCATE " + [...outflowTables, "finance_outflow_reads"].join(","),
  ])
    await assert.rejects(
      probe(() => db.query(statement)),
      { code: "42501" },
    );
  await assert.rejects(
    probe(() => downgradeOutflows(db)),
    /Preserve finance outflow history/,
  );
  assert.equal((await db.query("SELECT count(*) FROM finance_outflows")).rows[0].count, "3");
  console.log(
    "PASS refund and settlement constraints, append only, fail closed with facts, nonempty downgrade",
  );
}
