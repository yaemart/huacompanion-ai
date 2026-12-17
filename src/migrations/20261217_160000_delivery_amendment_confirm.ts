import type { MigrateUpArgs, MigrateDownArgs } from "@payloadcms/db-postgres";

export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
 CREATE TABLE delivery_amendment_actions(
  id serial PRIMARY KEY, service_case_id integer NOT NULL,amendment_id integer NOT NULL,
  staff_id integer REFERENCES staff(id),customer_id integer REFERENCES customer_accounts(id),
  revision integer NOT NULL,status text NOT NULL,operation_key uuid NOT NULL,
  fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
  previous_fingerprint text NOT NULL CHECK(previous_fingerprint ~ '^[a-f0-9]{64}$'),
  record text NOT NULL,signature text NOT NULL CHECK(signature ~ '^[a-f0-9]{64}$'),
  FOREIGN KEY(amendment_id,service_case_id) REFERENCES delivery_amendment_events(id,service_case_id),
  UNIQUE(amendment_id,revision),UNIQUE(customer_id,operation_key),UNIQUE(staff_id,operation_key),
  CHECK(num_nonnulls(staff_id,customer_id)=1 AND
   ((staff_id IS NOT NULL AND ((status='sent' AND revision=4) OR (status='withdrawn' AND revision IN(4,5)))) OR
    (customer_id IS NOT NULL AND status IN('confirmed','declined') AND revision=5)))
 );
 CREATE UNIQUE INDEX delivery_successor ON delivery_amendment_actions(service_case_id,previous_fingerprint) WHERE status='confirmed';
 CREATE INDEX delivery_effective ON delivery_amendment_actions(service_case_id,id DESC) WHERE status='confirmed';
 ALTER TABLE delivery_items ADD COLUMN amendment_action_id integer REFERENCES delivery_amendment_actions(id);
 CREATE TRIGGER delivery_write BEFORE INSERT OR UPDATE OR DELETE ON delivery_amendment_actions FOR EACH ROW EXECUTE FUNCTION delivery_storage_guard();
 CREATE TRIGGER delivery_truncate BEFORE TRUNCATE ON delivery_amendment_actions FOR EACH STATEMENT EXECUTE FUNCTION delivery_storage_guard();
 DROP TRIGGER delivery_write ON delivery_items;
 CREATE TRIGGER delivery_write BEFORE INSERT ON delivery_items FOR EACH ROW WHEN (NEW.amendment_action_id IS NULL) EXECUTE FUNCTION delivery_storage_guard();
 CREATE TRIGGER delivery_item_immutable BEFORE UPDATE OR DELETE ON delivery_items FOR EACH ROW EXECUTE FUNCTION delivery_storage_guard();
 CREATE FUNCTION delivery_added_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
  IF pg_trigger_depth()<>2 OR NOT EXISTS(SELECT 1 FROM delivery_amendment_actions a
    WHERE a.id=NEW.amendment_action_id AND a.service_case_id=NEW.service_case_id AND a.status='confirmed') THEN
   RAISE EXCEPTION 'Unbound amendment item' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
 END $$;
 CREATE TRIGGER delivery_added BEFORE INSERT ON delivery_items FOR EACH ROW WHEN (NEW.amendment_action_id IS NOT NULL) EXECUTE FUNCTION delivery_added_guard();
 CREATE FUNCTION delivery_apply_amendment() RETURNS trigger LANGUAGE plpgsql AS $$
 DECLARE draft delivery_amendment_events%ROWTYPE; prior text;
 BEGIN
  SELECT e.* INTO draft FROM delivery_amendment_events e JOIN delivery_amendment_slots s
   ON s.service_case_id=e.service_case_id AND s.amendment_id=e.amendment_id
   WHERE e.id=NEW.amendment_id AND e.service_case_id=NEW.service_case_id AND e.previous_fingerprint=NEW.previous_fingerprint
   AND e.fingerprint=NEW.fingerprint FOR UPDATE OF s;
  IF NOT FOUND OR NOT EXISTS(SELECT 1 FROM delivery_amendment_events e WHERE e.amendment_id=NEW.amendment_id AND e.status='approved')
   OR (NEW.revision=5 AND NOT EXISTS(SELECT 1 FROM delivery_amendment_actions a WHERE a.amendment_id=NEW.amendment_id AND a.status='sent')) THEN
    RAISE EXCEPTION 'Missing approved amendment' USING ERRCODE='23514';
  END IF;
  SELECT COALESCE((SELECT fingerprint FROM delivery_amendment_actions WHERE service_case_id=NEW.service_case_id
   AND status='confirmed' AND id<>NEW.id ORDER BY id DESC LIMIT 1),b.contract_fingerprint) INTO prior FROM delivery_batches b WHERE b.id=draft.batch_id;
  IF prior IS DISTINCT FROM NEW.previous_fingerprint THEN RAISE EXCEPTION 'Stale amendment' USING ERRCODE='23514'; END IF;
  IF NEW.status='confirmed' THEN
   INSERT INTO delivery_items(id,batch_id,service_case_id,quote_id,line_id,quantity,unit,amendment_action_id)
    SELECT (a->>'itemID')::int,draft.batch_id,NEW.service_case_id,draft.quote_id,l->>'lineId',(l->>'quantity')::int,l->>'unit',NEW.id
    FROM jsonb_array_elements(NEW.record::jsonb->'assigned') a
    JOIN jsonb_array_elements(draft.record::jsonb#>'{material,bundle,quote,lines}') l ON l->>'lineId'=a->>'lineId';
   IF (SELECT count(*) FROM delivery_items WHERE amendment_action_id=NEW.id)
    <>coalesce(jsonb_array_length(draft.record::jsonb#>'{material,bundle,quote,lines}'),0) THEN
    RAISE EXCEPTION 'Incomplete amendment items' USING ERRCODE='23514';
   END IF;
  END IF;
  IF NEW.status<>'sent' THEN
    DELETE FROM delivery_amendment_slots WHERE service_case_id=NEW.service_case_id AND amendment_id=NEW.amendment_id;
  END IF;
  RETURN NEW;
 END $$;
 CREATE TRIGGER delivery_apply AFTER INSERT ON delivery_amendment_actions FOR EACH ROW EXECUTE FUNCTION delivery_apply_amendment();
 `);
}
export async function down({ db }: MigrateDownArgs) {
  await db.execute(`LOCK TABLE delivery_amendment_actions,delivery_items IN ACCESS EXCLUSIVE MODE;
 DO $$ BEGIN IF EXISTS(SELECT 1 FROM delivery_amendment_actions) THEN RAISE EXCEPTION 'Preserve amendment decisions' USING ERRCODE='23514'; END IF; END $$;
 DROP TRIGGER delivery_added ON delivery_items;
 DROP TRIGGER delivery_item_immutable ON delivery_items;
 DROP TRIGGER delivery_write ON delivery_items;
 ALTER TABLE delivery_items DROP COLUMN amendment_action_id;
 CREATE TRIGGER delivery_write BEFORE INSERT OR UPDATE OR DELETE ON delivery_items FOR EACH ROW EXECUTE FUNCTION delivery_storage_guard();
 DROP TABLE delivery_amendment_actions;
 DROP FUNCTION delivery_apply_amendment(),delivery_added_guard();`);
}
