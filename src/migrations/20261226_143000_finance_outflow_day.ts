import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

// Settlement evidence need not have a customer payment. Keep its actual event
// and case rather than manufacturing an inbound payment for the audit.
export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
 CREATE TABLE finance_outflow_reads(
  id serial PRIMARY KEY,staff_id integer NOT NULL REFERENCES staff(id),
  case_id integer NOT NULL,event_id integer NOT NULL,evidence uuid NOT NULL,
  accessed_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY(event_id,case_id) REFERENCES finance_outflows(event_id,case_id),
  FOREIGN KEY(evidence,case_id) REFERENCES finance_payment_evidence(reference,case_id)
 );
 CREATE TRIGGER finance_append BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON finance_outflow_reads
 FOR EACH STATEMENT EXECUTE FUNCTION finance_storage_guard();
 `);
}
export async function down({ db }: MigrateDownArgs) {
  await db.execute(`
 DO $$ BEGIN
 IF EXISTS(SELECT FROM finance_outflow_reads) OR EXISTS(
 SELECT FROM finance_reconciliations WHERE report::jsonb ? 'outflow')
 THEN RAISE EXCEPTION 'Preserve outflow reports and access history' USING ERRCODE='23514';
 END IF;
 END $$;
 DROP TABLE finance_outflow_reads;
 `);
}
