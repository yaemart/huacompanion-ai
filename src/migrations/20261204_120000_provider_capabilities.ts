import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`
    CREATE TYPE enum_provider_capabilities_subject_type AS ENUM ('staff','provider');
    CREATE TYPE enum_provider_capabilities_review_state AS ENUM ('draft','verified','rejected');
    CREATE TYPE enum_provider_capabilities_accepting AS ENUM ('open','paused');
    CREATE FUNCTION catalog_capability_languages(v jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
      SELECT CASE WHEN jsonb_typeof(v)='array' THEN jsonb_array_length(v) BETWEEN 1 AND 7
        AND NOT EXISTS(SELECT 1 FROM jsonb_array_elements(v) e WHERE jsonb_typeof(e)<>'string'
          OR e#>>'{}' NOT IN ('zh','en','es','fr','de','it','ar'))
        AND (SELECT count(DISTINCT e::text) FROM jsonb_array_elements(v) e)=jsonb_array_length(v)
      ELSE false END $$;
    CREATE FUNCTION catalog_capability_time(v timestamptz) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
      SELECT v IS NULL OR (isfinite(v) AND v>='0001-01-01T00:00:00Z'::timestamptz
        AND v<'10000-01-01T00:00:00Z'::timestamptz) $$;
    CREATE TABLE provider_capabilities (
      id serial PRIMARY KEY, team_id integer NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
      subject_type enum_provider_capabilities_subject_type NOT NULL,
      staff_id integer REFERENCES staff(id) ON DELETE RESTRICT,
      provider_id integer REFERENCES providers(id) ON DELETE RESTRICT,
      owner_id integer NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
      product_key varchar(50) NOT NULL, action_code varchar(50) NOT NULL,
      city varchar(30) NOT NULL CHECK(city='shanghai'), languages jsonb NOT NULL CHECK(catalog_capability_languages(languages)),
      qualification_basis varchar(4000) CHECK(qualification_basis IS NULL OR length(trim(qualification_basis))>0),
      checked_by_id integer REFERENCES staff(id) ON DELETE RESTRICT,
      checked_at timestamptz(3) CHECK(catalog_capability_time(checked_at)),
      valid_from timestamptz(3) CHECK(catalog_capability_time(valid_from)),
      valid_until timestamptz(3) CHECK(catalog_capability_time(valid_until)),
      review_due_at timestamptz(3) CHECK(catalog_capability_time(review_due_at)),
      review_state enum_provider_capabilities_review_state NOT NULL,
      accepting enum_provider_capabilities_accepting NOT NULL,
      backup_id integer REFERENCES provider_capabilities(id) ON DELETE RESTRICT CHECK(backup_id<>id),
      revision numeric NOT NULL CHECK(revision>=1 AND revision<=9007199254740991 AND revision=trunc(revision)),
      updated_at timestamptz(3) NOT NULL DEFAULT now() CHECK(catalog_capability_time(updated_at)),
      created_at timestamptz(3) NOT NULL DEFAULT now() CHECK(catalog_capability_time(created_at)),
      CHECK((subject_type='staff' AND staff_id IS NOT NULL AND provider_id IS NULL)
        OR (subject_type='provider' AND provider_id IS NOT NULL AND staff_id IS NULL)),
      CHECK((product_key='sh-arrival-assistance' AND action_code IN ('arrival-checklist','arrival-coordination','life-orientation'))
        OR (product_key='sh-driving-assistance' AND action_code IN ('driving-screening','driving-materials','driving-translation','driving-booking','driving-accompaniment'))
        OR (product_key='sh-car-rental-coordination' AND action_code IN ('rental-needs','rental-terms','rental-handover'))),
      CHECK(valid_from IS NULL OR valid_until IS NULL OR valid_from<valid_until),
      CHECK(checked_at IS NULL OR review_due_at IS NULL OR checked_at<review_due_at),
      CHECK(review_state<>'verified' OR (qualification_basis IS NOT NULL AND checked_by_id IS NOT NULL
        AND checked_at IS NOT NULL AND valid_from IS NOT NULL AND valid_until IS NOT NULL AND review_due_at IS NOT NULL))
    );
    CREATE INDEX provider_capabilities_scope_idx ON provider_capabilities(team_id,product_key,action_code);
    CREATE INDEX provider_capabilities_created_at_idx ON provider_capabilities(created_at);
    CREATE INDEX provider_capabilities_updated_at_idx ON provider_capabilities(updated_at);
  `);
}
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`LOCK TABLE provider_capabilities IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM provider_capabilities) THEN
      RAISE EXCEPTION 'Preserve capability history before rollback'; END IF; END $$;
    DROP TABLE provider_capabilities;
    DROP FUNCTION catalog_capability_languages(jsonb),catalog_capability_time(timestamptz);
    DROP TYPE enum_provider_capabilities_subject_type,enum_provider_capabilities_review_state,enum_provider_capabilities_accepting;
  `);
}
