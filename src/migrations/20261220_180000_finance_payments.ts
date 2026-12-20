import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = [
  "finance_payment_assignments",
  "finance_payment_roots",
  "finance_payment_reviews",
  "finance_payments",
  "finance_payment_evidence",
];

export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
    -- Evidence is provisioned only by the isolated fixture. No client can create a bank fact.
    CREATE TABLE finance_payment_evidence(
      reference uuid PRIMARY KEY, case_id integer NOT NULL REFERENCES finance_term_scopes(case_id),
      customer_id integer REFERENCES customer_accounts(id), source text NOT NULL CHECK(source IN ('bank','provider','channel')),
      content_digest text NOT NULL CHECK(content_digest ~ '^[a-f0-9]{64}$'),
      settlement jsonb CHECK(settlement IS NULL OR (customer_id IS NULL AND jsonb_typeof(settlement)='object')),
      UNIQUE(reference,case_id)
    );
    CREATE TABLE finance_payments(
      id serial PRIMARY KEY, case_id integer NOT NULL REFERENCES finance_term_scopes(case_id),
      team_id integer NOT NULL REFERENCES teams(id), quote_id integer NOT NULL REFERENCES service_quotes(id),
      event_id integer UNIQUE NOT NULL REFERENCES finance_events(id), command jsonb NOT NULL,
      evidence uuid NOT NULL, FOREIGN KEY(evidence,case_id) REFERENCES finance_payment_evidence(reference,case_id),
      normalized text, normalization_version integer CHECK(normalization_version>0),
      CHECK((normalized IS NULL)=(normalization_version IS NULL)),
      CHECK((command->>'action' IN ('register-payment','submit-payment-evidence')) IS TRUE),
      previous_id integer UNIQUE, UNIQUE(id,case_id), UNIQUE(id,case_id,quote_id),
      FOREIGN KEY(previous_id,case_id) REFERENCES finance_payments(id,case_id)
    );
    CREATE INDEX finance_pending_lookup ON finance_payments(case_id,normalized);
    CREATE TABLE finance_payment_reviews(
      payment_id integer PRIMARY KEY REFERENCES finance_payments(id),
      event_id integer NOT NULL UNIQUE REFERENCES finance_events(id),
      command jsonb NOT NULL, verified boolean NOT NULL, UNIQUE(payment_id,verified),
      CHECK((command->>'action'=CASE WHEN verified THEN 'verify-payment' ELSE 'reject-payment' END) IS TRUE)
    );
    CREATE TABLE finance_payment_roots(
      id serial PRIMARY KEY, payment_id integer UNIQUE NOT NULL, verified boolean NOT NULL CHECK(verified),
      FOREIGN KEY(payment_id,verified) REFERENCES finance_payment_reviews(payment_id,verified),
      channel text NOT NULL, merchant_account_id integer NOT NULL CHECK(merchant_account_id>0),
      direction text NOT NULL CHECK(direction='inbound'), normalized text NOT NULL CHECK(normalized ~ '^[A-Z0-9]{6,64}$'),
      normalization_version integer NOT NULL CHECK(normalization_version>0),
      UNIQUE(channel,merchant_account_id,direction,normalized),
      amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000),
      currency text NOT NULL CHECK(currency IN ('CNY','USD','EUR','GBP','AED')),
      evidence uuid NOT NULL UNIQUE REFERENCES finance_payment_evidence(reference), UNIQUE(id,payment_id)
    );
    CREATE TABLE finance_payment_assignments(
      root_id integer PRIMARY KEY, payment_id integer UNIQUE NOT NULL, case_id integer NOT NULL, quote_id integer NOT NULL,
      terms_id integer NOT NULL REFERENCES finance_term_bindings(terms_id),
      FOREIGN KEY(root_id,payment_id) REFERENCES finance_payment_roots(id,payment_id),
      FOREIGN KEY(payment_id,case_id,quote_id) REFERENCES finance_payments(id,case_id,quote_id),
      FOREIGN KEY(terms_id,quote_id) REFERENCES finance_terms(id,quote_id)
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
      RAISE EXCEPTION 'Preserve finance payments' USING ERRCODE='23514';
    END IF; END $$;
    DROP TABLE ${tables.join(",")};`);
}
