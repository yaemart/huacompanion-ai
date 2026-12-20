import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = [
  "finance_term_approvals",
  "finance_term_reviews",
  "finance_terms",
  "finance_term_scopes",
];
const digest = "varchar NOT NULL CHECK";
export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
    CREATE TABLE finance_term_scopes(
      case_id integer PRIMARY KEY REFERENCES service_cases(id) ON DELETE RESTRICT
    );
    CREATE TABLE finance_terms(
      id serial PRIMARY KEY,
      case_id integer NOT NULL REFERENCES finance_term_scopes(case_id),
      quote_id integer NOT NULL UNIQUE REFERENCES service_quotes(id),
      version integer NOT NULL CHECK(version>0),
      previous_id integer UNIQUE,
      previous_version integer GENERATED ALWAYS AS (version-1) STORED,
      plan jsonb NOT NULL CHECK(jsonb_typeof(plan)='object'),
      terms_digest ${digest}(terms_digest ~ '^[a-f0-9]{64}$'),
      joint_digest ${digest}(joint_digest ~ '^[a-f0-9]{64}$'),
      seal ${digest}(seal ~ '^[a-f0-9]{64}$'),
      CHECK ((version=1)=(previous_id IS NULL)),
      CHECK ((plan->>'caseID')::integer=case_id AND (plan->>'quoteID')::integer=quote_id),
      UNIQUE(case_id,version), UNIQUE(id,case_id,version), UNIQUE(id,quote_id),
      FOREIGN KEY(previous_id,case_id,previous_version) REFERENCES finance_terms(id,case_id,version)
    );
    CREATE TABLE finance_term_reviews(
      terms_id integer PRIMARY KEY,quote_id integer NOT NULL,
      review_event_id integer UNIQUE NOT NULL REFERENCES service_events(id),
      reviewer_id integer NOT NULL REFERENCES staff(id),
      seal ${digest}(seal ~ '^[a-f0-9]{64}$'),
      FOREIGN KEY(terms_id,quote_id) REFERENCES finance_terms(id,quote_id)
    );
    CREATE TABLE finance_term_approvals(
      terms_id integer PRIMARY KEY REFERENCES finance_term_reviews(terms_id),
      event_id integer UNIQUE NOT NULL REFERENCES finance_events(id),
      command jsonb NOT NULL CHECK(command->>'action'='approve-terms'),
      envelope ${digest}(envelope ~ '^[a-f0-9]{64}$')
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
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM finance_term_scopes) THEN
      RAISE EXCEPTION 'Preserve finance terms' USING ERRCODE='23514';
    END IF; END $$;
    DROP TABLE ${tables.join(",")};`);
}
