import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = ["finance_reconciliations", "finance_statements", "finance_evidence_reads"];
export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
 ALTER TABLE finance_events ADD COLUMN reconciliation_case_id integer REFERENCES finance_term_scopes(case_id),
 ADD CONSTRAINT finance_day_case CHECK((action='reconcile')=(reconciliation_case_id IS NOT NULL));
 CREATE INDEX finance_day_case_lookup ON finance_events(reconciliation_case_id) WHERE reconciliation_case_id IS NOT NULL;
 CREATE TABLE finance_statements(
 id serial PRIMARY KEY, case_id integer NOT NULL REFERENCES finance_term_scopes(case_id),
 provider integer NOT NULL CHECK(provider>=0),channel text NOT NULL CHECK(channel='fixture-bank'),
 account integer NOT NULL CHECK(account>0),currency text NOT NULL CHECK(currency IN ('CNY','USD','EUR','GBP','AED')),
 business_day date NOT NULL,entries jsonb NOT NULL CHECK(jsonb_typeof(entries)='array')
 );
 CREATE INDEX finance_statement_scope ON finance_statements(case_id,provider,channel,account,currency,business_day,id);
 CREATE TABLE finance_evidence_reads(
 id serial PRIMARY KEY,staff_id integer NOT NULL REFERENCES staff(id),
 case_id integer NOT NULL REFERENCES finance_term_scopes(case_id),
 payment_id integer NOT NULL REFERENCES finance_payments(id),
 evidence uuid NOT NULL REFERENCES finance_payment_evidence(reference),
 accessed_at timestamptz NOT NULL DEFAULT clock_timestamp()
 );
 CREATE TABLE finance_reconciliations(
 event_id integer PRIMARY KEY REFERENCES finance_events(id),
 statement_id integer NOT NULL REFERENCES finance_statements(id),
 scope text NOT NULL,version integer NOT NULL CHECK(version>0),
 previous integer UNIQUE REFERENCES finance_reconciliations(event_id),
 command jsonb NOT NULL CHECK((command->>'action'='reconcile') IS TRUE),
 report text NOT NULL, reviewer integer NOT NULL REFERENCES staff(id),
 due_at timestamptz NOT NULL, UNIQUE(scope,version),
 CHECK((version=1)=(previous IS NULL))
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
 RAISE EXCEPTION 'Preserve finance reconciliation history' USING ERRCODE='23514';
 END IF; END $$;

 DROP TABLE ${tables.join(",")};
 ALTER TABLE finance_events DROP COLUMN reconciliation_case_id;`);
}
