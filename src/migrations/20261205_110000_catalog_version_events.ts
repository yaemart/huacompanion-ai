import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`CREATE TABLE catalog_version_events (
    id serial PRIMARY KEY, key varchar(80) NOT NULL UNIQUE,
    actor_id integer NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
    team_id integer NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
    price_id integer REFERENCES catalog_price_versions(id) ON DELETE RESTRICT,
    cost_id integer REFERENCES catalog_cost_versions(id) ON DELETE RESTRICT,
    kind varchar(64) NOT NULL CHECK(kind IN ('price','cost')),
    action varchar(64) NOT NULL CHECK(action IN ('create-draft','revise-draft','submit','reject')),
    operation_key varchar(64) NOT NULL CHECK(operation_key ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'),
    input_digest varchar(64) NOT NULL CHECK(input_digest ~ '^[a-f0-9]{64}$'),
    epoch varchar(64) NOT NULL CHECK(epoch ~ '^[a-f0-9]{64}$'),
    result_digest varchar(64) NOT NULL CHECK(result_digest ~ '^[a-f0-9]{64}$'),
    result jsonb NOT NULL CHECK((jsonb_typeof(result)='object') IS TRUE),
    created_at timestamptz(3) NOT NULL DEFAULT now(), updated_at timestamptz(3) NOT NULL DEFAULT now(),
    CHECK(key=actor_id::text||':'||operation_key),
    CHECK((kind='price' AND price_id IS NOT NULL AND cost_id IS NULL)
      OR (kind='cost' AND cost_id IS NOT NULL AND price_id IS NULL)));
    CREATE FUNCTION catalog_version_event_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'Catalog version receipts are append-only' USING ERRCODE='23514'; END $$;
    CREATE TRIGGER catalog_version_event_immutable BEFORE UPDATE OR DELETE ON catalog_version_events
      FOR EACH ROW EXECUTE FUNCTION catalog_version_event_immutable();
    CREATE TRIGGER catalog_version_event_no_truncate BEFORE TRUNCATE ON catalog_version_events
      FOR EACH STATEMENT EXECUTE FUNCTION catalog_version_event_immutable();`);
}
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`LOCK TABLE catalog_version_events IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM catalog_version_events) THEN
      RAISE EXCEPTION 'Preserve catalog version receipts before rollback'; END IF; END $$;
    DROP TABLE catalog_version_events; DROP FUNCTION catalog_version_event_immutable();`);
}
