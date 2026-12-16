import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Itemization locks the case and the accepted quote before reading them. Direct CMS
  // updates already hold their target row lock, so never take an advisory lock here.
  await db.execute(`
    -- A second command key can recover the original event without a second business receipt.
    CREATE TABLE delivery_itemize_keys (
      staff_id integer NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
      operation_key varchar NOT NULL CHECK(operation_key ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'),
      event_id integer NOT NULL REFERENCES delivery_receipts(event_id) ON DELETE RESTRICT,
      input_digest varchar NOT NULL CHECK(input_digest ~ '^[a-f0-9]{64}$'),
      signature varchar NOT NULL CHECK(signature ~ '^[a-f0-9]{64}$'),
      PRIMARY KEY(staff_id,operation_key)
    );
    CREATE TRIGGER delivery_write BEFORE INSERT OR UPDATE OR DELETE ON delivery_itemize_keys
      FOR EACH ROW EXECUTE FUNCTION delivery_storage_guard();
    CREATE TRIGGER delivery_truncate BEFORE TRUNCATE ON delivery_itemize_keys
      FOR EACH STATEMENT EXECUTE FUNCTION delivery_storage_guard();
    CREATE FUNCTION delivery_distinct_key() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF (TG_TABLE_NAME='delivery_itemize_keys' AND EXISTS(
        SELECT 1 FROM delivery_receipts WHERE staff_id=NEW.staff_id AND operation_key=NEW.operation_key))
        OR (TG_TABLE_NAME='delivery_receipts' AND EXISTS(
        SELECT 1 FROM delivery_itemize_keys WHERE staff_id=NEW.staff_id AND operation_key=NEW.operation_key)) THEN
        RAISE EXCEPTION 'Delivery key already used' USING ERRCODE='23505';
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER delivery_write_key BEFORE INSERT ON delivery_receipts
      FOR EACH ROW EXECUTE FUNCTION delivery_distinct_key();
    CREATE TRIGGER delivery_write_key BEFORE INSERT ON delivery_itemize_keys
      FOR EACH ROW EXECUTE FUNCTION delivery_distinct_key();
    CREATE FUNCTION delivery_parent_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF TG_TABLE_NAME='service_cases' THEN
        IF EXISTS(SELECT 1 FROM delivery_batches WHERE service_case_id=OLD.id)
          AND (TG_OP='DELETE' OR NEW.revision < OLD.revision OR
            (NEW.inquiry_id,NEW.stage,NEW.latest_quote_id,NEW.accepted_quote_id,NEW.provider_id,
             NEW.resource_confirmed,NEW.scheduled_at,NEW.public_arrangement,NEW.internal_arrangement,NEW.completed_at)
            IS DISTINCT FROM
            (OLD.inquiry_id,OLD.stage,OLD.latest_quote_id,OLD.accepted_quote_id,OLD.provider_id,
             OLD.resource_confirmed,OLD.scheduled_at,OLD.public_arrangement,OLD.internal_arrangement,OLD.completed_at)) THEN
          RAISE EXCEPTION 'Preserve delivery parent' USING ERRCODE='23514';
        END IF;
      ELSIF EXISTS(SELECT 1 FROM delivery_batches WHERE service_case_id=OLD.service_case_id AND quote_id=OLD.id) THEN
        RAISE EXCEPTION 'Preserve delivery parent quote' USING ERRCODE='23514';
      END IF;
      IF TG_OP='DELETE' THEN RETURN OLD; END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER delivery_parent BEFORE UPDATE OR DELETE ON service_cases
      FOR EACH ROW EXECUTE FUNCTION delivery_parent_guard();
    CREATE TRIGGER delivery_parent BEFORE UPDATE OR DELETE ON service_quotes
      FOR EACH ROW EXECUTE FUNCTION delivery_parent_guard();
  `);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`
    LOCK TABLE delivery_batches IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM delivery_batches) THEN
      RAISE EXCEPTION 'Preserve delivery history' USING ERRCODE='23514';
    END IF; END $$;
    DROP TRIGGER delivery_write_key ON delivery_receipts;
    DROP TABLE delivery_itemize_keys;
    DROP FUNCTION delivery_distinct_key();
    DROP TRIGGER delivery_parent ON service_quotes;
    DROP TRIGGER delivery_parent ON service_cases;
    DROP FUNCTION delivery_parent_guard();
  `);
}
