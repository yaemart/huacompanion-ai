import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = [
  "delivery_batches",
  "delivery_items",
  "delivery_bindings",
  "delivery_events",
  "delivery_receipts",
];
const owner = "service_case_id integer NOT NULL REFERENCES service_cases(id) ON DELETE RESTRICT";
const quote = "quote_id integer NOT NULL REFERENCES service_quotes(id) ON DELETE RESTRICT";
const actors = `staff_id integer REFERENCES staff(id) ON DELETE RESTRICT,
  customer_id integer REFERENCES customer_accounts(id) ON DELETE RESTRICT,
  CHECK (num_nonnulls(staff_id,customer_id)=1)`;

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`
    CREATE TABLE delivery_batches (
      id serial PRIMARY KEY, ${owner}, ${quote}, quote_revision integer NOT NULL CHECK (quote_revision>0),
      contract_fingerprint varchar NOT NULL CHECK (contract_fingerprint ~ '^[a-f0-9]{64}$'),
      confirmation_event_id integer NOT NULL REFERENCES service_events(id) ON DELETE RESTRICT,
      UNIQUE(service_case_id,quote_id), UNIQUE(id,service_case_id,quote_id),
      UNIQUE(id,service_case_id), UNIQUE(id,quote_revision,contract_fingerprint)
    );
    CREATE TABLE delivery_items (
      id serial PRIMARY KEY, batch_id integer NOT NULL, ${owner}, ${quote}, line_id varchar NOT NULL,
      quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 10000), unit varchar NOT NULL CHECK(unit IN ('per-hour','per-action')),
      status varchar NOT NULL DEFAULT 'pending' CHECK(status='pending'), revision integer NOT NULL DEFAULT 1 CHECK(revision=1),
      UNIQUE(service_case_id,quote_id,line_id), UNIQUE(id,batch_id,service_case_id,quote_id,line_id),
      FOREIGN KEY(batch_id,service_case_id,quote_id) REFERENCES delivery_batches(id,service_case_id,quote_id) ON DELETE RESTRICT
    );
    CREATE TABLE delivery_bindings (
      id serial PRIMARY KEY, batch_id integer NOT NULL, item_id integer NOT NULL UNIQUE, ${owner}, ${quote},
      line_id varchar NOT NULL, quote_revision integer NOT NULL, contract_fingerprint varchar NOT NULL,
      FOREIGN KEY(item_id,batch_id,service_case_id,quote_id,line_id)
        REFERENCES delivery_items(id,batch_id,service_case_id,quote_id,line_id) ON DELETE RESTRICT,
      FOREIGN KEY(batch_id,quote_revision,contract_fingerprint)
        REFERENCES delivery_batches(id,quote_revision,contract_fingerprint) ON DELETE RESTRICT
    );
    CREATE TABLE delivery_events (
      id serial PRIMARY KEY, batch_id integer NOT NULL UNIQUE, ${owner}, ${actors},
      action varchar NOT NULL CHECK(action='itemize' AND staff_id IS NOT NULL),
      occurred_at timestamptz NOT NULL DEFAULT now(), UNIQUE(id,batch_id,service_case_id),
      FOREIGN KEY(batch_id,service_case_id) REFERENCES delivery_batches(id,service_case_id) ON DELETE RESTRICT
    );
    CREATE TABLE delivery_receipts (
      id serial PRIMARY KEY, batch_id integer NOT NULL, ${owner}, event_id integer NOT NULL UNIQUE, ${actors},
      operation_key varchar NOT NULL CHECK(operation_key ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'),
      input_digest varchar NOT NULL CHECK(input_digest ~ '^[a-f0-9]{64}$'), signature varchar NOT NULL CHECK(signature ~ '^[a-f0-9]{64}$'),
      UNIQUE(staff_id,operation_key), UNIQUE(customer_id,operation_key),
      FOREIGN KEY(event_id,batch_id,service_case_id) REFERENCES delivery_events(id,batch_id,service_case_id) ON DELETE RESTRICT
    );
    CREATE FUNCTION delivery_storage_owner(token text) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT EXISTS(SELECT 1 FROM pg_database d JOIN pg_db_role_setting s ON s.setdatabase=d.oid AND s.setrole=0
        WHERE d.datname=current_database() AND token ~ '^[a-f0-9]{32}$'
        AND shobj_description(d.oid,'pg_database')='hua-crm-restore:'||token
        AND ('hua.delivery_owner='||token)=ANY(s.setconfig))
    $$;
    CREATE FUNCTION delivery_storage_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE token text := current_setting('hua.delivery_run',true);
    BEGIN
      IF TG_OP<>'INSERT' OR NOT delivery_storage_owner(token) OR
        (SELECT count(DISTINCT objid) FROM pg_locks WHERE pid=pg_backend_pid() AND locktype='advisory'
          AND classid=0 AND objsubid=1 AND granted AND mode='ExclusiveLock' AND objid IN (726271,726281,726283,726272))<>4 THEN
        RAISE EXCEPTION 'Delivery storage requires owned transaction' USING ERRCODE='23514';
      END IF;
      IF TG_TABLE_NAME='delivery_batches' THEN
        IF NOT EXISTS (SELECT 1 FROM service_quotes q JOIN service_cases c ON c.id=q.service_case_id AND c.accepted_quote_id=q.id
          JOIN service_quote_v3_receipts r ON r.service_case_id=c.id AND r.quote_id=q.id AND r.event_id=NEW.confirmation_event_id
          JOIN service_events e ON e.id=r.event_id AND e.action='confirm' AND e.customer_id=r.customer_id
          WHERE q.id=NEW.quote_id AND c.id=NEW.service_case_id AND q.line_format=3 AND q.status='accepted'
          AND q.revision=NEW.quote_revision AND q.contract_fingerprint=NEW.contract_fingerprint
          AND r.record->>'action'='confirm' AND r.record->'result'->>'fingerprint'=q.contract_fingerprint) THEN
          RAISE EXCEPTION 'Delivery confirmation origin mismatch' USING ERRCODE='23514';
        END IF;
      ELSIF TG_TABLE_NAME='delivery_items' THEN
        IF NOT EXISTS (SELECT 1 FROM service_quotes q CROSS JOIN LATERAL jsonb_array_elements(q.lines) l
          WHERE q.id=NEW.quote_id AND l->>'lineId'=NEW.line_id AND l->>'unit'=NEW.unit
          AND l->'quantity'=to_jsonb(NEW.quantity)) THEN
          RAISE EXCEPTION 'Delivery frozen line mismatch' USING ERRCODE='23514';
        END IF;
      ELSIF TG_TABLE_NAME='delivery_receipts' THEN
        IF NOT EXISTS (SELECT 1 FROM delivery_events e WHERE e.id=NEW.event_id
          AND e.staff_id IS NOT DISTINCT FROM NEW.staff_id AND e.customer_id IS NOT DISTINCT FROM NEW.customer_id) THEN
          RAISE EXCEPTION 'Delivery receipt actor mismatch' USING ERRCODE='23514';
        END IF;
      END IF;
      RETURN NEW;
    END $$;
    CREATE FUNCTION delivery_storage_complete() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF NOT EXISTS(SELECT 1 FROM delivery_receipts r WHERE r.batch_id=NEW.id) OR
        (SELECT count(*) FROM delivery_bindings WHERE batch_id=NEW.id)
          <> (SELECT jsonb_array_length(lines) FROM service_quotes WHERE id=NEW.quote_id) THEN
        RAISE EXCEPTION 'Incomplete delivery batch' USING ERRCODE='23514';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER delivery_sealed AFTER INSERT ON delivery_batches DEFERRABLE INITIALLY DEFERRED
      FOR EACH ROW EXECUTE FUNCTION delivery_storage_complete();
    ${tables
      .map(
        (table) => `CREATE TRIGGER delivery_write BEFORE INSERT OR UPDATE OR DELETE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION delivery_storage_guard();
      CREATE TRIGGER delivery_truncate BEFORE TRUNCATE ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION delivery_storage_guard();`,
      )
      .join("\n")}
  `);
}
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`LOCK TABLE ${tables.join(",")} IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF ${tables.map((table) => `EXISTS(SELECT 1 FROM ${table})`).join(" OR ")} THEN
      RAISE EXCEPTION 'Preserve delivery history' USING ERRCODE='23514'; END IF; END $$;
    DROP TABLE ${tables.toReversed().join(",")};
    DROP FUNCTION delivery_storage_complete(),delivery_storage_guard(),delivery_storage_owner(text);`);
}
