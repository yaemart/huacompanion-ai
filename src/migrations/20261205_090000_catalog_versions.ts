import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`CREATE FUNCTION catalog_version_time(v timestamptz) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
    SELECT v IS NULL OR (isfinite(v) AND v>='0001-01-01T00:00:00Z'::timestamptz
      AND v<'10000-01-01T00:00:00Z'::timestamptz) $$;
    CREATE FUNCTION catalog_version_reason(v text) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
      SELECT v IS NULL OR length(btrim(v,
        U&'\\0009\\000A\\000B\\000C\\000D\\0020\\00A0\\1680' ||
        U&'\\2000\\2001\\2002\\2003\\2004\\2005\\2006\\2007\\2008\\2009\\200A' ||
        U&'\\2028\\2029\\202F\\205F\\3000\\FEFF'))>0 $$;
    CREATE FUNCTION catalog_version_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP IN ('DELETE','TRUNCATE') THEN RAISE EXCEPTION 'Preserve catalog version history' USING ERRCODE='23514'; END IF;
      IF TG_OP='INSERT' THEN
        IF NEW.state<>'draft' OR NEW.revision<>1 THEN
          RAISE EXCEPTION 'New catalog versions must be drafts' USING ERRCODE='23514'; END IF;
      ELSE
        IF OLD.state='retired' OR NEW.revision<>OLD.revision+1
          OR ROW(NEW.id,NEW.team_id,NEW.owner_id,NEW.product_key,NEW.action_code,NEW.currency,NEW.unit,NEW.version,NEW.created_at)
            IS DISTINCT FROM ROW(OLD.id,OLD.team_id,OLD.owner_id,OLD.product_key,OLD.action_code,OLD.currency,OLD.unit,OLD.version,OLD.created_at)
          OR NOT ((OLD.state='draft' AND NEW.state IN ('draft','review'))
            OR (OLD.state='review' AND NEW.state IN ('draft','effective'))
            OR (OLD.state='effective' AND NEW.state='retired'))
          OR (NOT (OLD.state='draft' AND NEW.state='draft') AND NEW.definition IS DISTINCT FROM OLD.definition)
          OR (OLD.state='effective' AND ROW(NEW.reviewed_by_id,NEW.reviewed_at,NEW.review_reason)
            IS DISTINCT FROM ROW(OLD.reviewed_by_id,OLD.reviewed_at,OLD.review_reason)) THEN
          RAISE EXCEPTION 'Catalog version history is immutable' USING ERRCODE='23514'; END IF;
      END IF; RETURN NEW; END $$;`);
  for (const kind of ["price", "cost"]) {
    const table = `catalog_${kind}_versions`;
    const complete =
      kind === "price"
        ? "definition->>'baseMinor' IS NOT NULL AND jsonb_typeof(definition->'scopeSnapshot')='object'"
        : "scenario_key IS NOT NULL AND jsonb_typeof(definition->'labor')='object'" +
          " AND jsonb_typeof(definition->'expenses')='object'";
    await db.execute(`CREATE TYPE enum_${table}_state AS ENUM ('draft','review','effective','retired');
      CREATE TABLE ${table} (
        id serial PRIMARY KEY,
        team_id integer NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
        owner_id integer NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
        reviewed_by_id integer REFERENCES staff(id) ON DELETE RESTRICT,
        product_key varchar(100) NOT NULL, action_code varchar(100) NOT NULL,
        currency varchar(100) NOT NULL CHECK(currency IN ('CNY','USD','EUR','GBP','AED')),
        unit varchar(100) NOT NULL CHECK(unit IN ('per-action','per-hour')),
        version numeric NOT NULL CHECK(version BETWEEN 1 AND 9007199254740991 AND version=trunc(version)),
        revision numeric NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991 AND revision=trunc(revision)),
        state enum_${table}_state NOT NULL,
        valid_from timestamptz(3) CHECK(catalog_version_time(valid_from)),
        valid_until timestamptz(3) CHECK(catalog_version_time(valid_until)),
        reviewed_at timestamptz(3) CHECK(catalog_version_time(reviewed_at)),
        scope_revision varchar(64) CHECK(scope_revision IS NULL OR scope_revision~'^[a-f0-9]{64}$'),
        review_reason varchar(2000) CHECK(catalog_version_reason(review_reason)),
        retire_reason varchar(2000) CHECK(catalog_version_reason(retire_reason)),
        definition jsonb NOT NULL CHECK((jsonb_typeof(definition)='object' AND definition->>'kind'='${kind}') IS TRUE),
        ${
          kind === "cost"
            ? `scenario_key varchar(160), staff_id integer REFERENCES staff(id) ON DELETE RESTRICT,
          provider_id integer REFERENCES providers(id) ON DELETE RESTRICT,
          capability_id integer REFERENCES provider_capabilities(id) ON DELETE RESTRICT,
          CHECK(scenario_key IS NOT DISTINCT FROM definition->>'scenarioKey'),
          CHECK(capability_id IS NOT DISTINCT FROM (definition->>'capabilityID')::integer),
          CHECK(staff_id IS NOT DISTINCT FROM CASE WHEN definition->>'subjectType'='staff' THEN (definition->>'subjectID')::integer END),
          CHECK(provider_id IS NOT DISTINCT FROM CASE WHEN definition->>'subjectType'='provider' THEN (definition->>'subjectID')::integer END),`
            : ""
        }
        created_at timestamptz(3) NOT NULL DEFAULT now(), updated_at timestamptz(3) NOT NULL DEFAULT now(),
        CHECK((team_id::text=definition->>'teamID' AND product_key=definition->>'productKey'
          AND action_code=definition->>'actionCode' AND currency=definition->>'currency' AND unit=definition->>'unit') IS TRUE),
        CHECK(scope_revision IS NOT DISTINCT FROM definition->>'scopeRevision'),
        CHECK(valid_from IS NOT DISTINCT FROM (definition->>'validFrom')::timestamptz),
        CHECK(valid_until IS NOT DISTINCT FROM (definition->>'validUntil')::timestamptz),
        CHECK(valid_from IS NULL OR valid_until IS NULL OR valid_from<valid_until),
        CHECK((state IN ('effective','retired') AND reviewed_by_id IS NOT NULL AND reviewed_by_id<>owner_id
          AND reviewed_at IS NOT NULL AND review_reason IS NOT NULL)
          OR (state IN ('draft','review') AND reviewed_by_id IS NULL AND reviewed_at IS NULL AND review_reason IS NULL)),
        CHECK((state='retired' AND retire_reason IS NOT NULL) OR (state<>'retired' AND retire_reason IS NULL)),
        CHECK((state='draft' OR (valid_from IS NOT NULL AND valid_until IS NOT NULL AND scope_revision IS NOT NULL
          AND ${complete})) IS TRUE)
      );
      CREATE UNIQUE INDEX ${table}_version_unique ON ${table}
        (team_id,product_key,action_code,currency,unit,${kind === "cost" ? "scenario_key," : ""}version) NULLS NOT DISTINCT;
      CREATE INDEX ${table}_created_at_idx ON ${table}(created_at);
      CREATE INDEX ${table}_updated_at_idx ON ${table}(updated_at);
      CREATE TRIGGER catalog_version_history BEFORE INSERT OR UPDATE OR DELETE ON ${table}
        FOR EACH ROW EXECUTE FUNCTION catalog_version_history();
      CREATE TRIGGER catalog_version_no_truncate BEFORE TRUNCATE ON ${table}
        FOR EACH STATEMENT EXECUTE FUNCTION catalog_version_history();`);
  }
}
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`LOCK TABLE catalog_price_versions,catalog_cost_versions IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM catalog_price_versions) OR EXISTS(SELECT 1 FROM catalog_cost_versions) THEN
      RAISE EXCEPTION 'Preserve catalog versions before rollback'; END IF; END $$;
    DROP TABLE catalog_cost_versions,catalog_price_versions;
    DROP TYPE enum_catalog_price_versions_state,enum_catalog_cost_versions_state;
    DROP FUNCTION catalog_version_history(),catalog_version_time(timestamptz),catalog_version_reason(text);`);
}
