import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

// Frozen migration, independent of future protocol additions. No historical facts are inferred.
export const outflowTables = [
  "finance_outflows",
  "finance_refund_rights",
  "finance_outflow_sources",
  "finance_refunds",
  "finance_refund_parts",
  "finance_service_segments",
  "finance_payables",
  "finance_payable_adjustments",
  "finance_settlements",
  "finance_settlement_allocations",
  "finance_outflow_attempts",
  "finance_outflow_transactions",
  "finance_outflow_pending",
] as const;

const money = "amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000)";
const currency = "currency text NOT NULL CHECK(currency IN ('CNY','USD','EUR','GBP','AED'))";
const link = `event_id integer NOT NULL, case_id integer NOT NULL,
  FOREIGN KEY(event_id,case_id) REFERENCES finance_outflows(event_id,case_id) ON DELETE RESTRICT`;
const actions = `'request-refund','agree-refund','request-refund-for-case','propose-refund','approve-refund','reject-refund',
  'propose-payable','approve-payable','dispute-payable','resolve-dispute','adjust-payable',
  'propose-settlement','approve-settlement','cancel-outflow','start-outflow','mark-outflow-unknown',
  'record-outflow','verify-outflow','fail-outflow','record-remittance-return','verify-remittance-return',
  'request-outflow-reversal','review-outflow-reversal'`;

const journal = `
  ALTER TABLE finance_events ADD CONSTRAINT finance_event_action UNIQUE(id,action);
  CREATE TABLE finance_outflows(
    id serial PRIMARY KEY, event_id integer NOT NULL UNIQUE REFERENCES finance_receipts(event_id)
      ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
    action varchar NOT NULL CHECK(action IN (${actions})),
    FOREIGN KEY(event_id,action) REFERENCES finance_events(id,action) ON DELETE RESTRICT,
    case_id integer NOT NULL, terms_id integer NOT NULL,
    FOREIGN KEY(terms_id,case_id) REFERENCES finance_terms(id,case_id) ON DELETE RESTRICT,
    object_key uuid NOT NULL, revision integer NOT NULL CHECK(revision>0),
    previous_id integer UNIQUE, previous_revision integer GENERATED ALWAYS AS (revision-1) STORED,
    CHECK ((revision=1)=(previous_id IS NULL)), UNIQUE(object_key,revision),
    UNIQUE(id,case_id,object_key,revision), UNIQUE(event_id,case_id),
    FOREIGN KEY(previous_id,case_id,object_key,previous_revision)
      REFERENCES finance_outflows(id,case_id,object_key,revision) ON DELETE RESTRICT,
    command jsonb NOT NULL CHECK((jsonb_typeof(command)='object' AND command->>'action'=action
      AND command->>'protocol'='finance-outflow-v1' AND (command->>'caseID')::integer=case_id) IS TRUE)
  );
  CREATE INDEX finance_outflow_case ON finance_outflows(case_id,event_id);

  ALTER TABLE finance_payment_roots ADD CONSTRAINT finance_root_currency UNIQUE(id,currency);
  CREATE TABLE finance_refund_rights(
    ${link}, right_key uuid PRIMARY KEY, origin_line uuid, matter_key uuid NOT NULL, ${currency},
    surplus_root_id integer, CHECK(num_nonnulls(origin_line,surplus_root_id)=1),
    FOREIGN KEY(surplus_root_id,currency) REFERENCES finance_payment_roots(id,currency) ON DELETE RESTRICT,
    UNIQUE NULLS NOT DISTINCT(case_id,origin_line,surplus_root_id,matter_key), UNIQUE(right_key,case_id,currency)
  );
  ALTER TABLE finance_allocation_batches ADD CONSTRAINT finance_batch_origin UNIQUE(id,case_id,root_id);
  ALTER TABLE finance_allocations ADD CONSTRAINT finance_detail_origin UNIQUE(source_detail_id,batch_id);
  ALTER TABLE finance_transfer_pairs ADD CONSTRAINT finance_credit_origin UNIQUE(credit_key,payment_key);
  ALTER TABLE finance_payer_proofs ADD CONSTRAINT finance_proof_root UNIQUE(payment_key,root_id);
  CREATE TABLE finance_outflow_sources(
    ${link}, source_key uuid PRIMARY KEY, root_id integer NOT NULL, ${currency},
    FOREIGN KEY(root_id,currency) REFERENCES finance_payment_roots(id,currency) ON DELETE RESTRICT,
    detail_id uuid UNIQUE, batch_id integer, credit_key uuid UNIQUE, payment_key uuid, surplus boolean NOT NULL,
    CHECK ((detail_id IS NOT NULL)=(batch_id IS NOT NULL) AND (credit_key IS NOT NULL)=(payment_key IS NOT NULL)),
    CHECK (num_nonnulls(detail_id,credit_key)+surplus::integer=1),
    FOREIGN KEY(detail_id,batch_id) REFERENCES finance_allocations(source_detail_id,batch_id) ON DELETE RESTRICT,
    FOREIGN KEY(batch_id,case_id,root_id) REFERENCES finance_allocation_batches(id,case_id,root_id) ON DELETE RESTRICT,
    FOREIGN KEY(credit_key,payment_key) REFERENCES finance_transfer_pairs(credit_key,payment_key) ON DELETE RESTRICT,
    FOREIGN KEY(payment_key,root_id) REFERENCES finance_payer_proofs(payment_key,root_id) ON DELETE RESTRICT,
    UNIQUE(source_key,case_id,currency)
  );
  CREATE UNIQUE INDEX finance_one_surplus ON finance_outflow_sources(root_id) WHERE surplus;
  CREATE TABLE finance_refunds(
    ${link}, PRIMARY KEY(event_id), aftercare_key uuid NOT NULL,
    basis_digest text NOT NULL CHECK(basis_digest ~ '^[a-f0-9]{64}$'), ${currency}, ${money},
    UNIQUE(event_id,case_id,currency)
  );
  CREATE TABLE finance_refund_parts(
    event_id integer NOT NULL, case_id integer NOT NULL, ${currency}, ${money},
    right_key uuid NOT NULL,
    FOREIGN KEY(right_key,case_id,currency) REFERENCES finance_refund_rights(right_key,case_id,currency) ON DELETE RESTRICT,
    source_key uuid NOT NULL, source_revision integer NOT NULL CHECK(source_revision>0),
    destination_ref uuid NOT NULL, PRIMARY KEY(event_id,source_key),
    FOREIGN KEY(event_id,case_id,currency) REFERENCES finance_refunds(event_id,case_id,currency) ON DELETE RESTRICT,
    FOREIGN KEY(source_key,case_id,currency) REFERENCES finance_outflow_sources(source_key,case_id,currency) ON DELETE RESTRICT
  );`;

const obligations = `
  ALTER TABLE delivery_bindings ADD CONSTRAINT finance_item_case UNIQUE(item_id,service_case_id);
  CREATE TABLE finance_service_segments(
    ${link}, segment_key uuid PRIMARY KEY, item_id integer NOT NULL,
    FOREIGN KEY(item_id,case_id) REFERENCES delivery_bindings(item_id,service_case_id) ON DELETE RESTRICT,
    beneficiary uuid NOT NULL, contract_version integer NOT NULL CHECK(contract_version>0),
    quantity integer NOT NULL CHECK(quantity>0), acceptance_digest text NOT NULL CHECK(acceptance_digest ~ '^[a-f0-9]{64}$'),
    UNIQUE(segment_key,case_id,beneficiary,contract_version)
  );
  CREATE TABLE finance_payables(
    ${link}, payable_id serial PRIMARY KEY, UNIQUE(event_id), source_key uuid NOT NULL, beneficiary uuid NOT NULL,
    contract_version integer NOT NULL CHECK(contract_version>0), kind text NOT NULL CHECK(kind IN ('service','remittance','commission')),
    segment_key uuid, collection_key uuid, due_at timestamptz NOT NULL, ${currency}, ${money},
    CHECK ((kind='service')=(segment_key IS NOT NULL) AND (kind='remittance')=(collection_key IS NOT NULL)),
    FOREIGN KEY(segment_key,case_id,beneficiary,contract_version)
      REFERENCES finance_service_segments(segment_key,case_id,beneficiary,contract_version) ON DELETE RESTRICT,
    FOREIGN KEY(collection_key,case_id,currency) REFERENCES finance_outflow_sources(source_key,case_id,currency) ON DELETE RESTRICT,
    UNIQUE NULLS NOT DISTINCT(case_id,source_key,kind,contract_version,beneficiary,segment_key),
    UNIQUE(payable_id,case_id,currency,beneficiary), UNIQUE(segment_key), UNIQUE(collection_key)
  );
  CREATE TABLE finance_payable_adjustments(
    ${link}, payable_id integer NOT NULL, beneficiary uuid NOT NULL, ${currency}, ${money},
    direction text NOT NULL CHECK(direction IN ('increase','decrease','freeze','release')),
    trigger_event integer NOT NULL REFERENCES finance_events(id) ON DELETE RESTRICT,
    rule_version integer NOT NULL CHECK(rule_version>0), PRIMARY KEY(event_id,payable_id),
    UNIQUE(payable_id,trigger_event,rule_version),
    FOREIGN KEY(payable_id,case_id,currency,beneficiary) REFERENCES finance_payables(payable_id,case_id,currency,beneficiary) ON DELETE RESTRICT
  );
  CREATE TABLE finance_settlements(
    ${link}, PRIMARY KEY(event_id), beneficiary uuid NOT NULL, destination_ref uuid NOT NULL,
    ${currency}, ${money}, UNIQUE(event_id,case_id,currency,beneficiary)
  );
  CREATE TABLE finance_settlement_allocations(
    event_id integer NOT NULL, case_id integer NOT NULL, beneficiary uuid NOT NULL, ${currency}, ${money},
    payable_id integer NOT NULL, allocation_revision integer NOT NULL CHECK(allocation_revision>0),
    PRIMARY KEY(event_id,payable_id),
    FOREIGN KEY(event_id,case_id,currency,beneficiary) REFERENCES finance_settlements(event_id,case_id,currency,beneficiary) ON DELETE RESTRICT,
    FOREIGN KEY(payable_id,case_id,currency,beneficiary) REFERENCES finance_payables(payable_id,case_id,currency,beneficiary) ON DELETE RESTRICT
  );
  CREATE TABLE finance_outflow_attempts(
    ${link}, attempt_key uuid PRIMARY KEY, UNIQUE(event_id), hold_key uuid NOT NULL, approval_id integer NOT NULL, ${currency}, ${money},
    FOREIGN KEY(approval_id,case_id) REFERENCES finance_outflows(event_id,case_id) ON DELETE RESTRICT,
    UNIQUE(approval_id,hold_key), UNIQUE(attempt_key,case_id,currency,amount_minor)
  );
  CREATE TABLE finance_outflow_transactions(
    ${link}, PRIMARY KEY(event_id), attempt_key uuid UNIQUE, ${currency}, ${money},
    channel text NOT NULL, merchant_account_id integer NOT NULL CHECK(merchant_account_id>0),
    direction text NOT NULL CHECK(direction IN ('inbound','outbound')),
    CHECK((direction='outbound')=(attempt_key IS NOT NULL)),
    normalized text NOT NULL CHECK(normalized ~ '^[A-Z0-9]{6,64}$'),
    normalization_version integer NOT NULL CHECK(normalization_version>0),
    evidence uuid NOT NULL UNIQUE, FOREIGN KEY(evidence,case_id) REFERENCES finance_payment_evidence(reference,case_id) ON DELETE RESTRICT,
    FOREIGN KEY(attempt_key,case_id,currency,amount_minor) REFERENCES finance_outflow_attempts(attempt_key,case_id,currency,amount_minor) ON DELETE RESTRICT,
    UNIQUE(channel,merchant_account_id,direction,normalized)
  );
  CREATE TABLE finance_outflow_pending(
    ${link}, purpose text NOT NULL CHECK(purpose IN ('commission','supplier','reconciliation')),
    source_key uuid NOT NULL, rule_version integer NOT NULL CHECK(rule_version>0),
    PRIMARY KEY(event_id,purpose,source_key,rule_version)
  );`;

const checks = `
  -- The two journals use the same reference namespace. Both insert paths already
  -- hold the exclusive finance transaction locks before checking the other side.
  CREATE FUNCTION finance_check_reference() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF TG_TABLE_NAME='finance_payment_roots' THEN
      PERFORM 1 FROM public.finance_outflow_transactions
        WHERE (channel,merchant_account_id,direction,normalized)=(NEW.channel,NEW.merchant_account_id,NEW.direction,NEW.normalized);
    ELSE
      PERFORM 1 FROM public.finance_payment_roots
        WHERE (channel,merchant_account_id,direction,normalized)=(NEW.channel,NEW.merchant_account_id,NEW.direction,NEW.normalized);
    END IF;
    IF FOUND THEN RAISE EXCEPTION 'Duplicate finance reference' USING ERRCODE='23505'; END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER finance_unique_reference BEFORE INSERT ON finance_payment_roots
    FOR EACH ROW EXECUTE FUNCTION finance_check_reference();
  CREATE TRIGGER finance_unique_reference BEFORE INSERT ON finance_outflow_transactions
    FOR EACH ROW EXECUTE FUNCTION finance_check_reference();

  CREATE FUNCTION finance_source_owner() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NOT EXISTS (SELECT FROM public.finance_current_owners WHERE root_id=NEW.root_id AND case_id=NEW.case_id)
      OR (NEW.credit_key IS NOT NULL AND NOT EXISTS (
        SELECT FROM public.finance_transfer_pairs p JOIN public.finance_transfer_events e USING(event_id)
        WHERE p.credit_key=NEW.credit_key AND e.case_id=NEW.case_id)) THEN
      RAISE EXCEPTION 'Wrong payment owner' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER finance_source_owner AFTER INSERT ON finance_outflow_sources
    FOR EACH ROW EXECUTE FUNCTION finance_source_owner();
  CREATE FUNCTION finance_refund_owner() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NOT EXISTS (SELECT FROM public.finance_current_owners
      WHERE root_id=NEW.surplus_root_id AND case_id=NEW.case_id) THEN
      RAISE EXCEPTION 'Wrong surplus owner' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END $$;
  CREATE TRIGGER finance_refund_owner AFTER INSERT ON finance_refund_rights
    FOR EACH ROW WHEN (NEW.surplus_root_id IS NOT NULL) EXECUTE FUNCTION finance_refund_owner();

  CREATE FUNCTION finance_outflow_complete() RETURNS trigger LANGUAGE plpgsql AS $$
  DECLARE target integer; kind text; expected bigint; actual numeric;
  BEGIN
    IF TG_TABLE_NAME='finance_events' THEN target := NEW.id; ELSE target := NEW.event_id; END IF;
    SELECT o.action INTO kind FROM public.finance_outflows o JOIN public.finance_events e ON e.id=o.event_id
      WHERE o.event_id=target AND (e.actor_kind='customer')=(o.action IN ('request-refund','agree-refund'))
        AND o.command->>'operationKey'=e.operation_key;
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing or mismatched outflow journal' USING ERRCODE='23514'; END IF;
    IF TG_TABLE_NAME='finance_refund_parts' THEN
      IF NOT EXISTS (
        SELECT FROM public.finance_refund_rights r JOIN public.finance_outflow_sources s USING(case_id,currency)
        WHERE r.right_key=NEW.right_key AND s.source_key=NEW.source_key
          AND r.surplus_root_id IS NOT DISTINCT FROM CASE WHEN s.surplus THEN s.root_id END
      ) THEN RAISE EXCEPTION 'Refund right and source disagree' USING ERRCODE='23514'; END IF;
    END IF;
    IF TG_TABLE_NAME='finance_outflow_attempts' THEN
      IF NOT EXISTS (
        SELECT FROM public.finance_outflows o
        LEFT JOIN public.finance_settlements s USING(event_id,case_id)
        LEFT JOIN public.finance_refunds r USING(event_id,case_id)
        WHERE o.event_id=NEW.approval_id AND o.case_id=NEW.case_id
          AND ((o.action='approve-settlement' AND s.currency=NEW.currency AND s.amount_minor=NEW.amount_minor)
            OR (o.action='approve-refund' AND r.currency=NEW.currency AND r.amount_minor>=NEW.amount_minor))
      ) THEN RAISE EXCEPTION 'Invalid outflow approval' USING ERRCODE='23514'; END IF;
    END IF;
    IF TG_TABLE_NAME='finance_outflow_transactions' THEN
      IF (NEW.direction='outbound')<>(kind='verify-outflow') THEN
        RAISE EXCEPTION 'Wrong transaction direction' USING ERRCODE='23514';
      END IF;
    END IF;
    IF (TG_TABLE_NAME='finance_refunds' AND kind NOT IN
        ('request-refund','request-refund-for-case','propose-refund','approve-refund','agree-refund','reject-refund'))
      OR (TG_TABLE_NAME='finance_settlements' AND kind NOT IN ('propose-settlement','approve-settlement'))
      OR (TG_TABLE_NAME='finance_payables' AND kind<>'propose-payable')
      OR (TG_TABLE_NAME='finance_outflow_attempts' AND kind<>'start-outflow')
      OR (TG_TABLE_NAME='finance_outflow_transactions' AND kind NOT IN ('verify-outflow','verify-remittance-return')) THEN
      RAISE EXCEPTION 'Wrong outflow detail' USING ERRCODE='23514';
    END IF;
    IF kind IN ('request-refund','request-refund-for-case','propose-refund','approve-refund','agree-refund','reject-refund') THEN
      SELECT amount_minor INTO expected FROM public.finance_refunds WHERE event_id=target;
      SELECT sum(amount_minor) INTO actual FROM public.finance_refund_parts WHERE event_id=target;
    ELSIF kind IN ('propose-settlement','approve-settlement') THEN
      SELECT amount_minor INTO expected FROM public.finance_settlements WHERE event_id=target;
      SELECT sum(amount_minor) INTO actual FROM public.finance_settlement_allocations WHERE event_id=target;
    ELSE
      IF (kind='propose-payable' AND NOT EXISTS(SELECT FROM public.finance_payables WHERE event_id=target))
        OR (kind='start-outflow' AND NOT EXISTS(SELECT FROM public.finance_outflow_attempts WHERE event_id=target))
        OR (kind IN ('verify-outflow','verify-remittance-return') AND NOT EXISTS(SELECT FROM public.finance_outflow_transactions WHERE event_id=target))
        OR (kind='adjust-payable' AND NOT EXISTS(SELECT FROM public.finance_payable_adjustments WHERE event_id=target)) THEN
          RAISE EXCEPTION 'Missing outflow detail' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END IF;
    IF expected IS NULL OR actual IS DISTINCT FROM expected THEN
      RAISE EXCEPTION 'Incomplete outflow allocation' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END $$;
  CREATE CONSTRAINT TRIGGER finance_outflow_complete AFTER INSERT ON finance_events
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.action::text IN (${actions}))
    EXECUTE FUNCTION finance_outflow_complete();
  ${[
    "finance_refunds",
    "finance_settlements",
    "finance_payables",
    "finance_outflow_attempts",
    "finance_outflow_transactions",
    "finance_refund_parts",
    "finance_settlement_allocations",
  ]
    .map(
      (table) => `
    CREATE CONSTRAINT TRIGGER finance_outflow_complete AFTER INSERT ON ${table}
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_outflow_complete();`,
    )
    .join("\n")}
  ${outflowTables
    .map(
      (table) => `
    CREATE TRIGGER finance_append BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
      ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION finance_storage_guard();`,
    )
    .join("\n")}
`;

// Keep the P3a ownership and advisory lock requirements on both sides of the migration.
function appendGuard(versioned: boolean) {
  return `
    CREATE OR REPLACE FUNCTION finance_storage_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE token text := current_setting('hua.finance_run',true);
    BEGIN
      IF TG_OP<>'INSERT' OR public.finance_storage_owner(token${versioned ? ",CASE WHEN current_setting('hua.finance_ledger',true)='2' THEN 2 END" : ""}) IS NOT TRUE
        OR token IS DISTINCT FROM current_setting('hua.delivery_run',true)
        OR (SELECT count(DISTINCT objid) FROM pg_locks WHERE pid=pg_backend_pid()
          AND locktype='advisory' AND classid=0 AND objsubid=1 AND granted
          AND ((mode='ExclusiveLock' AND objid IN (726271,726281,726283,726272))
            OR (mode='ShareLock' AND objid=726286)))<>5 THEN
        RAISE EXCEPTION 'Finance append requires owned transaction' USING ERRCODE='42501';
      END IF;
      RETURN NULL;
    END $$;`;
}

export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
    ${journal}
    ${obligations}
    ${checks}
    ALTER FUNCTION public.finance_storage_owner(text) RENAME TO finance_storage_scope;
    CREATE FUNCTION finance_ledger_version() RETURNS integer LANGUAGE sql STABLE AS $$
      SELECT CASE WHEN ${outflowTables.map((t) => `to_regclass('public.${t}') IS NOT NULL`).join("\n AND ")} THEN 2 END
    $$;
    CREATE FUNCTION finance_storage_owner(token text) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT false
    $$;
    CREATE FUNCTION finance_storage_owner(token text, ledger integer) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT COALESCE(ledger=2 AND public.finance_ledger_version()=ledger
        AND public.finance_storage_scope(token),false)
    $$;
    ${appendGuard(true)}
  `);
}

export async function down({ db }: MigrateDownArgs) {
  await db.execute(`
    LOCK TABLE finance_events,${outflowTables.join(",")} IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF ${outflowTables.map((t) => `EXISTS(SELECT FROM ${t})`).join(" OR ")}
      OR EXISTS(SELECT FROM finance_events WHERE action IN (${actions})) THEN
      RAISE EXCEPTION 'Preserve finance outflow history' USING ERRCODE='23514';
    END IF; END $$;
    DROP TRIGGER finance_outflow_complete ON finance_events;
    DROP TRIGGER finance_unique_reference ON finance_payment_roots;
    DROP TABLE ${outflowTables.join(",")};
    DROP FUNCTION finance_refund_owner(),finance_source_owner(),finance_outflow_complete(),finance_check_reference(),finance_storage_owner(text);
    DROP FUNCTION finance_storage_owner(text,integer);
    DROP FUNCTION finance_ledger_version();
    ALTER FUNCTION finance_storage_scope(text) RENAME TO finance_storage_owner;
    ${appendGuard(false)}
    ALTER TABLE delivery_bindings DROP CONSTRAINT finance_item_case;
    ALTER TABLE finance_events DROP CONSTRAINT finance_event_action;
    ALTER TABLE finance_allocations DROP CONSTRAINT finance_detail_origin;
    ALTER TABLE finance_allocation_batches DROP CONSTRAINT finance_batch_origin;
    ALTER TABLE finance_payment_roots DROP CONSTRAINT finance_root_currency;
    ALTER TABLE finance_transfer_pairs DROP CONSTRAINT finance_credit_origin;
    ALTER TABLE finance_payer_proofs DROP CONSTRAINT finance_proof_root;
  `);
}
