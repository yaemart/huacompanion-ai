import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
    CREATE TABLE delivery_amendment_events (
      id serial PRIMARY KEY, amendment_id integer NOT NULL, service_case_id integer NOT NULL,
      batch_id integer NOT NULL, quote_id integer NOT NULL, staff_id integer NOT NULL REFERENCES staff(id),
      revision integer NOT NULL, status text NOT NULL, operation_key uuid NOT NULL,
      previous_fingerprint text NOT NULL CHECK(previous_fingerprint ~ '^[a-f0-9]{64}$'),
      fingerprint text NOT NULL CHECK(fingerprint ~ '^[a-f0-9]{64}$'),
      record text NOT NULL, signature text NOT NULL CHECK(signature ~ '^[a-f0-9]{64}$'),
      CHECK((revision=1 AND status='draft' AND id=amendment_id) OR
        (revision=2 AND status='pending') OR (revision=3 AND status IN ('approved','rejected'))),
      FOREIGN KEY(batch_id,service_case_id,quote_id) REFERENCES delivery_batches(id,service_case_id,quote_id),
      UNIQUE(staff_id,operation_key), UNIQUE(amendment_id,revision), UNIQUE(id,service_case_id),
      FOREIGN KEY(amendment_id,service_case_id) REFERENCES delivery_amendment_events(id,service_case_id)
    );
    CREATE INDEX delivery_amendment_case ON delivery_amendment_events(service_case_id,amendment_id);
    CREATE TABLE delivery_amendment_slots (
      service_case_id integer PRIMARY KEY, amendment_id integer NOT NULL UNIQUE,
      FOREIGN KEY(amendment_id,service_case_id) REFERENCES delivery_amendment_events(id,service_case_id)
    );
    CREATE FUNCTION delivery_slot_guard() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF pg_trigger_depth()<>2 OR TG_OP NOT IN ('INSERT','DELETE') THEN
        RAISE EXCEPTION 'Controlled amendment slot' USING ERRCODE='23514';
      END IF;
      IF TG_OP='DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END $$;
    CREATE FUNCTION delivery_amendment_step() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NEW.revision>1 AND NOT EXISTS(
        SELECT 1 FROM delivery_amendment_events e WHERE e.amendment_id=NEW.amendment_id AND e.revision=NEW.revision-1
        AND e.service_case_id=NEW.service_case_id AND e.batch_id=NEW.batch_id AND e.quote_id=NEW.quote_id
        AND e.fingerprint=NEW.fingerprint AND e.previous_fingerprint=NEW.previous_fingerprint
      ) THEN RAISE EXCEPTION 'Invalid amendment predecessor' USING ERRCODE='23514'; END IF;
      IF NEW.status='pending' THEN
        INSERT INTO delivery_amendment_slots VALUES(NEW.service_case_id,NEW.amendment_id);
      ELSIF NEW.status='rejected' THEN
        DELETE FROM delivery_amendment_slots WHERE service_case_id=NEW.service_case_id AND amendment_id=NEW.amendment_id;
        IF NOT FOUND THEN RAISE EXCEPTION 'Missing amendment slot' USING ERRCODE='23514'; END IF;
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER delivery_write BEFORE INSERT OR UPDATE OR DELETE ON delivery_amendment_events FOR EACH ROW EXECUTE FUNCTION delivery_storage_guard();
    CREATE TRIGGER delivery_truncate BEFORE TRUNCATE ON delivery_amendment_events FOR EACH STATEMENT EXECUTE FUNCTION delivery_storage_guard();
    CREATE TRIGGER amendment_step AFTER INSERT ON delivery_amendment_events FOR EACH ROW EXECUTE FUNCTION delivery_amendment_step();
    CREATE TRIGGER slot_write BEFORE INSERT OR UPDATE OR DELETE ON delivery_amendment_slots FOR EACH ROW EXECUTE FUNCTION delivery_slot_guard();
    CREATE TRIGGER slot_truncate BEFORE TRUNCATE ON delivery_amendment_slots FOR EACH STATEMENT EXECUTE FUNCTION delivery_slot_guard();
  `);
}
export async function down({ db }: MigrateDownArgs) {
  await db.execute(`LOCK TABLE delivery_amendment_events,delivery_amendment_slots IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM delivery_amendment_events) THEN
    RAISE EXCEPTION 'Preserve amendment history' USING ERRCODE='23514'; END IF; END $$;
    DROP TABLE delivery_amendment_slots,delivery_amendment_events;
    DROP FUNCTION delivery_amendment_step(),delivery_slot_guard();`);
}
