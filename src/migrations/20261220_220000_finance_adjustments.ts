import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = ["finance_adjustment_audits", "finance_adjustments", "finance_adjustment_blocks"];
export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
 ALTER TABLE finance_terms ADD CONSTRAINT finance_terms_case UNIQUE(id,case_id);
 CREATE TABLE finance_adjustments(
   event_id integer PRIMARY KEY REFERENCES finance_events(id), root_id integer NOT NULL, payment_id integer NOT NULL,
   FOREIGN KEY(root_id,payment_id) REFERENCES finance_payment_roots(id,payment_id),
   revision integer NOT NULL CHECK(revision>2), UNIQUE(payment_id,revision),
   case_id integer NOT NULL,terms_id integer NOT NULL, FOREIGN KEY(terms_id,case_id) REFERENCES finance_terms(id,case_id),
   target_case_id integer,target_terms_id integer,
   FOREIGN KEY(target_terms_id,target_case_id) REFERENCES finance_terms(id,case_id) MATCH FULL,
   CHECK(target_case_id<>case_id),command jsonb NOT NULL, snapshot jsonb NOT NULL,
   request_event integer UNIQUE, UNIQUE(event_id,root_id),
   FOREIGN KEY(request_event,root_id) REFERENCES finance_adjustments(event_id,root_id),
   evidence uuid UNIQUE REFERENCES finance_payment_evidence(reference),
   replacement uuid UNIQUE REFERENCES finance_payment_evidence(reference),
   CHECK((request_event IS NULL)=(evidence IS NOT NULL)),
   CHECK((command->>'action'=CASE WHEN request_event IS NULL THEN 'request-correction' ELSE 'review-correction' END) IS TRUE),
   previous_move integer,FOREIGN KEY(previous_move,root_id) REFERENCES finance_adjustments(event_id,root_id),
   moved boolean NOT NULL CHECK(moved IS NOT DISTINCT FROM
     (request_event IS NOT NULL AND target_case_id IS NOT NULL AND command->>'decision'='approve'))
 );
 CREATE UNIQUE INDEX finance_move_successor ON finance_adjustments(root_id,previous_move) NULLS NOT DISTINCT WHERE moved;
 CREATE TABLE finance_adjustment_audits(
   event_id integer NOT NULL REFERENCES finance_adjustments(event_id),case_id integer NOT NULL REFERENCES finance_term_scopes(case_id),
   effect text NOT NULL CHECK(effect IN ('frozen','rejected','released','received','amended','reversed')),
   PRIMARY KEY(event_id,case_id)
 );
 -- Only isolated test data may supply downstream holds until the corresponding ledgers exist.
 CREATE TABLE finance_adjustment_blocks(
   root_id integer NOT NULL REFERENCES finance_payment_roots(id),
   reason text NOT NULL CHECK(reason IN ('refund','remittance','settlement','unknown','dispute','consumed')),
   PRIMARY KEY(root_id,reason)
 );
 CREATE VIEW finance_current_owners AS
   SELECT a.root_id,a.payment_id,coalesce(m.target_case_id,a.case_id) AS case_id,
     coalesce(m.target_terms_id,a.terms_id) AS terms_id,m.event_id AS move_event
   FROM finance_payment_assignments a LEFT JOIN LATERAL (
     SELECT * FROM finance_adjustments d WHERE d.root_id=a.root_id AND d.moved ORDER BY d.revision DESC LIMIT 1
   ) m ON true;
 -- F08 assignments are immutable initial facts. A new batch must match the current owner.
 DO $$ DECLARE original name; BEGIN
   SELECT conname INTO STRICT original FROM pg_constraint WHERE conrelid='finance_allocation_batches'::regclass
     AND confrelid='finance_payment_assignments'::regclass AND contype='f';
   EXECUTE format('ALTER TABLE finance_allocation_batches DROP CONSTRAINT %I',original);
 END $$;
 ALTER TABLE finance_allocation_batches
   ADD CONSTRAINT finance_batch_root FOREIGN KEY(root_id,payment_id) REFERENCES finance_payment_roots(id,payment_id),
   ADD CONSTRAINT finance_batch_terms FOREIGN KEY(terms_id,case_id) REFERENCES finance_terms(id,case_id);
 CREATE FUNCTION finance_batch_owner() RETURNS trigger LANGUAGE plpgsql AS $$
 BEGIN
   IF NOT EXISTS(SELECT 1 FROM finance_current_owners o WHERE o.root_id=NEW.root_id AND o.payment_id=NEW.payment_id
     AND o.case_id=NEW.case_id AND o.terms_id=NEW.terms_id) OR EXISTS(
     SELECT 1 FROM finance_adjustments d WHERE d.root_id=NEW.root_id AND d.request_event IS NULL
       AND NOT EXISTS(SELECT 1 FROM finance_adjustments r WHERE r.request_event=d.event_id)
   ) THEN RAISE EXCEPTION 'Payment owner unavailable' USING ERRCODE='23514'; END IF;
   RETURN NEW;
 END $$;
 CREATE TRIGGER finance_owner_guard BEFORE INSERT ON finance_allocation_batches FOR EACH ROW EXECUTE FUNCTION finance_batch_owner();
 ${tables
   .map(
     (t) => `CREATE TRIGGER finance_append BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${t}
 FOR EACH STATEMENT EXECUTE FUNCTION finance_storage_guard();`,
   )
   .join("\n")}
 `);
}
export async function down({ db }: MigrateDownArgs) {
  await db.execute(`LOCK TABLE ${tables.join(",")} IN ACCESS EXCLUSIVE MODE;
 DO $$ BEGIN IF ${tables.map((t) => `EXISTS(SELECT 1 FROM ${t})`).join(" OR ")} THEN
 RAISE EXCEPTION 'Preserve finance adjustments' USING ERRCODE='23514'; END IF; END $$;
 DROP TRIGGER finance_owner_guard ON finance_allocation_batches;
 DROP FUNCTION finance_batch_owner();
 ALTER TABLE finance_allocation_batches DROP CONSTRAINT finance_batch_root,DROP CONSTRAINT finance_batch_terms,
 ADD FOREIGN KEY(root_id,payment_id,case_id,terms_id) REFERENCES finance_payment_assignments(root_id,payment_id,case_id,terms_id);
 DROP VIEW finance_current_owners;
 DROP TABLE ${tables.join(",")};
 ALTER TABLE finance_terms DROP CONSTRAINT finance_terms_case;`);
}
