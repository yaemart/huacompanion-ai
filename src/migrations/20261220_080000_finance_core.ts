import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = ["finance_events", "finance_receipts"];
const identity = `actor_kind varchar NOT NULL CHECK(actor_kind IN ('staff','customer')),
  actor_id integer NOT NULL CHECK(actor_id>0),
  operation_key varchar NOT NULL CHECK(operation_key ~ '^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'),
  action varchar NOT NULL CHECK(action ~ '^[a-z][a-z0-9-]{0,63}$'),
  input_digest varchar NOT NULL CHECK(input_digest ~ '^[a-f0-9]{64}$'),
  fact_digest varchar NOT NULL CHECK(fact_digest ~ '^[a-f0-9]{64}$'),
  UNIQUE(actor_kind,actor_id,operation_key)`;
const binding = "actor_kind,actor_id,operation_key,action,input_digest,fact_digest";

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`
    CREATE TABLE finance_events (
      id serial PRIMARY KEY, ${identity},
      staff_id integer REFERENCES staff(id) ON DELETE RESTRICT,
      customer_id integer REFERENCES customer_accounts(id) ON DELETE RESTRICT,
      occurred_at timestamptz NOT NULL DEFAULT now(),
      CHECK (num_nonnulls(staff_id,customer_id)=1 AND
        actor_id IS NOT DISTINCT FROM CASE actor_kind WHEN 'staff' THEN staff_id ELSE customer_id END),
      UNIQUE(id,${binding})
    );
    CREATE TABLE finance_receipts (
      id serial PRIMARY KEY, ${identity},
      event_id integer NOT NULL UNIQUE, object_id integer NOT NULL CHECK(object_id>0),
      revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
      result_code varchar NOT NULL CHECK(result_code IN ('recorded','rejected','revoked')),
      signature varchar NOT NULL CHECK(signature ~ '^[a-f0-9]{64}$'),
      FOREIGN KEY(event_id,${binding}) REFERENCES finance_events(id,${binding}) ON DELETE RESTRICT
    );
    CREATE FUNCTION finance_event_complete() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM public.finance_receipts WHERE event_id=NEW.id) THEN
        RAISE EXCEPTION 'Missing finance receipt' USING ERRCODE='23514';
      END IF;
      RETURN NEW;
    END $$;
    CREATE CONSTRAINT TRIGGER finance_complete AFTER INSERT ON finance_events
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_event_complete();

    CREATE FUNCTION finance_storage_owner(token text) RETURNS boolean LANGUAGE sql STABLE AS $$
      SELECT current_user='crm_owner' AND session_user='crm_owner'
        AND current_setting('server_version_num')::int BETWEEN 150000 AND 159999
        AND current_database() ~ '^hua_crm_test_[a-f0-9]{32}$'
        AND to_regclass('public.fixture_delivery_clearance') IS NULL
        AND public.delivery_storage_owner(token)
        AND EXISTS(SELECT 1 FROM pg_database d JOIN pg_db_role_setting s ON s.setdatabase=d.oid AND s.setrole=0
          WHERE d.datname=current_database() AND pg_get_userbyid(d.datdba)=current_user
          AND ('hua.finance_owner='||token)=ANY(s.setconfig))
    $$;
    CREATE FUNCTION finance_storage_guard() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE token text := current_setting('hua.finance_run',true);
    BEGIN
      IF TG_OP<>'INSERT' OR public.finance_storage_owner(token) IS NOT TRUE
        OR token IS DISTINCT FROM current_setting('hua.delivery_run',true)
        OR (SELECT count(DISTINCT objid) FROM pg_locks WHERE pid=pg_backend_pid()
          AND locktype='advisory' AND classid=0 AND objsubid=1 AND granted
          AND ((mode='ExclusiveLock' AND objid IN (726271,726281,726283,726272))
            OR (mode='ShareLock' AND objid=726286)))<>5 THEN
        RAISE EXCEPTION 'Finance append requires owned transaction' USING ERRCODE='42501';
      END IF;
      RETURN NULL;
    END $$;
    ${tables
      .map(
        (table) => `CREATE TRIGGER finance_append BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
      ON ${table} FOR EACH STATEMENT EXECUTE FUNCTION finance_storage_guard();`,
      )
      .join("\n")}
  `);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`LOCK TABLE ${tables.join(",")} IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM finance_events) OR EXISTS(SELECT 1 FROM finance_receipts) THEN
      RAISE EXCEPTION 'Preserve finance history' USING ERRCODE='23514';
    END IF; END $$;
    DROP TABLE finance_receipts,finance_events;
    DROP FUNCTION finance_event_complete(),finance_storage_guard(),finance_storage_owner(text);`);
}
