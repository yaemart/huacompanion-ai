import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`CREATE TABLE capability_operations (
    id serial PRIMARY KEY, key varchar(80) NOT NULL UNIQUE,
    actor_id integer NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
    team_id integer NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
    capability_id integer NOT NULL REFERENCES provider_capabilities(id) ON DELETE RESTRICT,
    operation_key varchar(64) NOT NULL CHECK(operation_key ~ '^[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}$'),
    action varchar(64) NOT NULL CHECK(action IN ('create','revise','verify','reject','pause')),
    input_digest varchar(64) NOT NULL CHECK(input_digest ~ '^[a-f0-9]{64}$'),
    epoch varchar(64) NOT NULL CHECK(epoch ~ '^[a-f0-9]{64}$'),
    result_digest varchar(64) NOT NULL CHECK(result_digest ~ '^[a-f0-9]{64}$'),
    result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
    updated_at timestamptz(3) NOT NULL DEFAULT now(), created_at timestamptz(3) NOT NULL DEFAULT now(),
    CHECK(key=actor_id::text||':'||operation_key));
    CREATE FUNCTION capability_operation_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'Capability receipts are append-only' USING ERRCODE='23514'; END $$;
    CREATE TRIGGER capability_operation_immutable BEFORE UPDATE OR DELETE ON capability_operations
      FOR EACH ROW EXECUTE FUNCTION capability_operation_immutable();
    CREATE TRIGGER capability_operation_no_truncate BEFORE TRUNCATE ON capability_operations
      FOR EACH STATEMENT EXECUTE FUNCTION capability_operation_immutable();`);
}
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`LOCK TABLE capability_operations IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM capability_operations) THEN
      RAISE EXCEPTION 'Preserve capability receipts before rollback'; END IF; END $$;
    DROP TABLE capability_operations;
    DROP FUNCTION capability_operation_immutable();`);
}
