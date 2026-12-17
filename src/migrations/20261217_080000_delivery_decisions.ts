import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
const tables = [
  "delivery_decision_grants",
  "delivery_grant_lapses",
  "delivery_decisions",
  "delivery_decision_events",
];
export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
 CREATE TABLE delivery_decision_grants(
  id serial PRIMARY KEY,service_case_id integer NOT NULL REFERENCES service_cases(id),
  customer_id integer NOT NULL REFERENCES customer_accounts(id),staff_id integer NOT NULL REFERENCES staff(id),
  view_id integer NOT NULL REFERENCES customer_business_grants(id),revision integer NOT NULL CHECK(revision>0),
  action text NOT NULL CHECK(action IN ('grant','revoke')),operation_key uuid NOT NULL,
  record text NOT NULL,signature text NOT NULL,
  UNIQUE(staff_id,operation_key),UNIQUE(customer_id,service_case_id,revision),UNIQUE(id,customer_id,service_case_id)
 );
 CREATE TABLE delivery_grant_lapses(
  grant_id integer PRIMARY KEY REFERENCES delivery_decision_grants(id),
  source_id integer NOT NULL REFERENCES customer_grant_sources(id),revoked_at timestamptz(3) NOT NULL
 );
 -- The view owner also handles CRM unlinks. Observe the last native source in that same
 -- transaction, including when an imported read-only source remains. Never reactivate it.
 CREATE FUNCTION delivery_revoke_view() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF OLD.revoked_at IS NULL AND NEW.revoked_at IS NOT NULL AND NEW.kind<>'legacy-import'
  AND NOT EXISTS(SELECT 1 FROM customer_grant_sources s WHERE s.grant_id=NEW.grant_id
   AND s.kind IN ('independent','crm-link') AND s.revoked_at IS NULL) THEN
    INSERT INTO delivery_grant_lapses(grant_id,source_id,revoked_at)
     SELECT g.id,NEW.id,NEW.revoked_at FROM
     (SELECT id,action FROM delivery_decision_grants WHERE view_id=NEW.grant_id ORDER BY revision DESC LIMIT 1) g
     WHERE g.action='grant' ON CONFLICT DO NOTHING;
  END IF;
  RETURN NEW;
 END $$;
 CREATE TRIGGER delivery_view_loss AFTER UPDATE OF revoked_at ON customer_grant_sources
 FOR EACH ROW EXECUTE FUNCTION delivery_revoke_view();
 CREATE FUNCTION delivery_lapse_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF TG_OP<>'INSERT' OR pg_trigger_depth()<>2 THEN
    RAISE EXCEPTION 'Preserve delivery view loss' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $$;
 CREATE TRIGGER delivery_write BEFORE INSERT OR UPDATE OR DELETE ON delivery_grant_lapses FOR EACH ROW EXECUTE FUNCTION delivery_lapse_guard();
 CREATE TRIGGER delivery_truncate BEFORE TRUNCATE ON delivery_grant_lapses FOR EACH STATEMENT EXECUTE FUNCTION delivery_lapse_guard();
 CREATE TABLE delivery_decisions(
  id serial PRIMARY KEY, item_id integer NOT NULL, batch_id integer NOT NULL, service_case_id integer NOT NULL,
  quote_id integer NOT NULL,line_id varchar NOT NULL,customer_id integer NOT NULL,grant_id integer NOT NULL,
  revision integer NOT NULL CHECK(revision>0),item_revision integer NOT NULL CHECK(item_revision>0),
  choice text NOT NULL CHECK(choice IN ('accept','cancel','dispute','continue')),record text NOT NULL,
  FOREIGN KEY(item_id,batch_id,service_case_id,quote_id,line_id) REFERENCES delivery_items(id,batch_id,service_case_id,quote_id,line_id),
  FOREIGN KEY(grant_id,customer_id,service_case_id) REFERENCES delivery_decision_grants(id,customer_id,service_case_id),
  UNIQUE(item_id,revision),UNIQUE(id,customer_id)
 );
 CREATE TABLE delivery_decision_events(
  decision_id integer PRIMARY KEY,customer_id integer NOT NULL,operation_key uuid NOT NULL, signature text NOT NULL,
  FOREIGN KEY(decision_id,customer_id) REFERENCES delivery_decisions(id,customer_id),UNIQUE(customer_id,operation_key)
 );
 ALTER TABLE delivery_decisions ADD CONSTRAINT delivery_decision_sealed FOREIGN KEY(id)
   REFERENCES delivery_decision_events(decision_id) DEFERRABLE INITIALLY DEFERRED;
 ${tables
   .filter((t) => t !== "delivery_grant_lapses")
   .map(
     (t) => `
  CREATE TRIGGER delivery_write BEFORE INSERT OR UPDATE OR DELETE ON ${t} FOR EACH ROW EXECUTE FUNCTION delivery_storage_guard();
  CREATE TRIGGER delivery_truncate BEFORE TRUNCATE ON ${t} FOR EACH STATEMENT EXECUTE FUNCTION delivery_storage_guard();`,
   )
   .join("\n")}
 `);
}
export async function down({ db }: MigrateDownArgs) {
  await db.execute(`LOCK TABLE ${tables.join(",")} IN ACCESS EXCLUSIVE MODE;
 DO $$ BEGIN IF ${tables.map((t) => "EXISTS(SELECT 1 FROM " + t + ")").join(" OR ")} THEN
 RAISE EXCEPTION 'Preserve delivery history' USING ERRCODE='23514'; END IF; END $$;
 DROP TRIGGER delivery_view_loss ON customer_grant_sources;
 DROP TABLE ${tables.join(",")};
 DROP FUNCTION delivery_lapse_guard(),delivery_revoke_view();`);
}
