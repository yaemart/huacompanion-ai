import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = ["finance_amendments", "finance_amendment_approvals"];

export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
 ALTER TABLE delivery_amendment_actions ADD CONSTRAINT finance_amend_action UNIQUE(id,amendment_id,service_case_id,fingerprint,previous_fingerprint);
 CREATE TABLE finance_amendment_approvals(
   amendment_id integer PRIMARY KEY, case_id integer NOT NULL, terms_id integer NOT NULL REFERENCES finance_term_bindings(terms_id),
   review_id integer UNIQUE NOT NULL, event_id integer UNIQUE NOT NULL REFERENCES finance_events(id),
   command jsonb NOT NULL CHECK((command->>'action'='approve-terms') IS TRUE),
   envelope text NOT NULL CHECK(envelope ~ '^[0-9a-f]{64}$'),
   UNIQUE(amendment_id,case_id,terms_id,event_id),
   FOREIGN KEY(amendment_id,case_id) REFERENCES delivery_amendment_events(id,service_case_id),
   FOREIGN KEY(review_id,case_id) REFERENCES delivery_amendment_events(id,service_case_id),
   FOREIGN KEY(terms_id,case_id) REFERENCES finance_terms(id,case_id)
 );
 CREATE TABLE finance_amendments(
   action_id integer PRIMARY KEY, amendment_id integer UNIQUE NOT NULL, case_id integer NOT NULL,
   terms_id integer NOT NULL, approval_event integer UNIQUE NOT NULL, version integer NOT NULL CHECK(version>1),
   fingerprint text NOT NULL, previous_fingerprint text NOT NULL,
   record text NOT NULL CHECK(jsonb_typeof(record::jsonb)='object'), signature text NOT NULL CHECK(signature ~ '^[0-9a-f]{64}$'),
   UNIQUE(case_id,version), UNIQUE(case_id,previous_fingerprint), UNIQUE(case_id,fingerprint),
   FOREIGN KEY(amendment_id,case_id,terms_id,approval_event) REFERENCES finance_amendment_approvals(amendment_id,case_id,terms_id,event_id),
   FOREIGN KEY(action_id,amendment_id,case_id,fingerprint,previous_fingerprint)
     REFERENCES delivery_amendment_actions(id,amendment_id,service_case_id,fingerprint,previous_fingerprint)
 );
 -- A replacement is bound by its confirmed action instead of the original itemization batch.
 ALTER TABLE finance_allocations DROP CONSTRAINT finance_allocations_item_id_fkey,
   ADD CONSTRAINT finance_allocations_item_id_fkey FOREIGN KEY(item_id) REFERENCES delivery_items(id);
 CREATE FUNCTION finance_allocation_item_guard() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
   IF NEW.item_id IS NOT NULL AND NOT EXISTS(
     SELECT 1 FROM delivery_items i JOIN finance_allocation_batches b ON b.case_id=i.service_case_id
     LEFT JOIN delivery_bindings d ON d.item_id=i.id LEFT JOIN finance_amendments a ON a.action_id=i.amendment_action_id AND a.terms_id=b.terms_id
     WHERE b.id=NEW.batch_id AND i.id=NEW.item_id AND i.line_id=NEW.line_id::text AND (d.item_id IS NOT NULL OR a.action_id IS NOT NULL)
   ) THEN RAISE EXCEPTION 'Unbound allocation item' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END $$;
 CREATE TRIGGER finance_allocation_item BEFORE INSERT ON finance_allocations FOR EACH ROW EXECUTE FUNCTION finance_allocation_item_guard();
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
 DO $$ BEGIN IF EXISTS(SELECT 1 FROM finance_amendment_approvals) OR EXISTS(SELECT 1 FROM finance_amendments) THEN
 RAISE EXCEPTION 'Preserve finance amendments' USING ERRCODE='23514'; END IF; END $$;
 DROP TRIGGER finance_allocation_item ON finance_allocations;
 DROP FUNCTION finance_allocation_item_guard();
 ALTER TABLE finance_allocations DROP CONSTRAINT finance_allocations_item_id_fkey,
 ADD CONSTRAINT finance_allocations_item_id_fkey FOREIGN KEY(item_id) REFERENCES delivery_bindings(item_id);
 DROP TABLE ${tables.join(",")};
 ALTER TABLE delivery_amendment_actions DROP CONSTRAINT finance_amend_action;`);
}
