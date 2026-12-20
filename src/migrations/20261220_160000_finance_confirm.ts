import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = ["finance_supplements", "finance_term_bindings"];
export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
    -- Revised, unsigned supplements can share the same original approval.
    ALTER TABLE finance_terms DROP CONSTRAINT finance_terms_quote_id_key;
    ALTER TABLE finance_term_reviews DROP CONSTRAINT finance_term_reviews_review_event_id_key;
    CREATE INDEX finance_terms_quote ON finance_terms(quote_id);
    CREATE TABLE finance_supplements(
      terms_id integer PRIMARY KEY REFERENCES finance_terms(id),
      event_id integer UNIQUE NOT NULL REFERENCES finance_events(id),
      command jsonb NOT NULL CHECK((command->>'action'='submit-terms') IS TRUE)
    );
    CREATE TABLE finance_term_bindings(
      terms_id integer PRIMARY KEY REFERENCES finance_term_approvals(terms_id),
      quote_id integer NOT NULL UNIQUE,
      FOREIGN KEY(terms_id,quote_id) REFERENCES finance_terms(id,quote_id),
      confirmation_event integer NOT NULL UNIQUE REFERENCES service_events(id),
      customer_id integer NOT NULL REFERENCES customer_accounts(id),
      operation_key varchar NOT NULL,
      UNIQUE(customer_id,operation_key),
      finance_event integer UNIQUE REFERENCES finance_events(id),
      command jsonb NOT NULL CHECK(jsonb_typeof(command)='object'),
      CHECK (((finance_event IS NULL AND command->>'action'='confirm' AND command->>'confirmationVersion'='3')
        OR (finance_event IS NOT NULL AND command->>'action'='sign-supplement')) IS TRUE),
      envelope varchar NOT NULL CHECK(envelope ~ '^[a-f0-9]{64}$'),
      signed_at timestamptz(3) NOT NULL,
      signature varchar NOT NULL CHECK(signature ~ '^[a-f0-9]{64}$')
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
  await db.execute(`LOCK TABLE finance_terms,finance_term_reviews,${tables.join(",")} IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM finance_supplements) OR EXISTS(SELECT 1 FROM finance_term_bindings) THEN
      RAISE EXCEPTION 'Preserve finance confirmations' USING ERRCODE='23514';
    END IF; END $$;
    DROP TABLE finance_term_bindings,finance_supplements;
    DROP INDEX finance_terms_quote;
    ALTER TABLE finance_terms ADD UNIQUE(quote_id);
    ALTER TABLE finance_term_reviews ADD UNIQUE(review_event_id);`);
}
