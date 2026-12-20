import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = ["finance_transfer_pairs", "finance_transfer_events", "finance_payer_proofs"];

export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
    CREATE TABLE finance_payer_proofs(
      payment_key uuid PRIMARY KEY, root_id integer NOT NULL, payment_id integer NOT NULL,
      evidence_event integer UNIQUE NOT NULL REFERENCES finance_events(id), payer_ref uuid NOT NULL,
      customer_id integer NOT NULL REFERENCES customer_accounts(id),
      FOREIGN KEY(root_id,payment_id) REFERENCES finance_payment_roots(id,payment_id)
    );
    CREATE TABLE finance_transfer_events(
      event_id integer PRIMARY KEY REFERENCES finance_events(id),
      consent_id integer UNIQUE REFERENCES finance_transfer_events(event_id),
      case_id integer NOT NULL,terms_id integer NOT NULL,command jsonb NOT NULL,snapshot text NOT NULL,
      FOREIGN KEY(terms_id,case_id) REFERENCES finance_terms(id,case_id),
      CHECK ((CASE WHEN consent_id IS NULL THEN command->>'action'='authorize-transfer'
        ELSE consent_id<event_id AND command->>'action' IN ('transfer','revoke-transfer') END) IS TRUE)
    );
    CREATE INDEX finance_transfers_by_case ON finance_transfer_events(case_id,event_id);
    CREATE TABLE finance_transfer_pairs(
      event_id integer NOT NULL REFERENCES finance_transfer_events(event_id),
      ordinal integer NOT NULL CHECK(ordinal>0), PRIMARY KEY(event_id,ordinal),
      payment_key uuid NOT NULL REFERENCES finance_payer_proofs(payment_key),
      detail_id uuid REFERENCES finance_allocations(source_detail_id), UNIQUE(event_id,detail_id),
      credit_key uuid UNIQUE NOT NULL, previous_credit uuid REFERENCES finance_transfer_pairs(credit_key),
      CHECK(num_nonnulls(detail_id,previous_credit)=1), UNIQUE(event_id,previous_credit),
      debit uuid NOT NULL,credit uuid NOT NULL CHECK(credit<>debit),
      amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000)
    );
    ${tables
      .map(
        (t) => `CREATE TRIGGER finance_append BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
      ON ${t} FOR EACH STATEMENT EXECUTE FUNCTION finance_storage_guard();`,
      )
      .join("\n")}
  `);
}
export async function down({ db }: MigrateDownArgs) {
  await db.execute(`LOCK TABLE ${tables.join(",")} IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF ${tables.map((t) => `EXISTS(SELECT 1 FROM ${t})`).join(" OR ")} THEN
      RAISE EXCEPTION 'Preserve finance transfers' USING ERRCODE='23514';
    END IF; END $$;
    DROP TABLE ${tables.join(",")};
`);
}
