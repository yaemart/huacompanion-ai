import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(String.raw`
    CREATE FUNCTION customer_access_valid_evidence(value text) RETURNS boolean
      LANGUAGE sql IMMUTABLE STRICT AS $$
      SELECT char_length(btrim(value,
        U&'\0009\000A\000B\000C\000D\0020\00A0\1680' ||
        U&'\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A' ||
        U&'\2028\2029\202F\205F\3000\FEFF')) BETWEEN 10 AND 2000;
    $$;
    CREATE TYPE enum_customer_business_grants_target_kind AS ENUM ('inquiry','service-case');
    CREATE TYPE enum_customer_business_grants_capability AS ENUM ('view','confirm-quote');
    CREATE TYPE enum_customer_grant_sources_kind AS ENUM ('independent','crm-link','legacy-import');
    CREATE TYPE enum_customer_access_cutovers_kind AS ENUM ('import','native');
    CREATE TYPE enum_customer_access_receipts_principal_kind AS ENUM ('staff','customer');
    CREATE TABLE customer_business_grants (
      id serial PRIMARY KEY, customer_id integer NOT NULL REFERENCES customer_accounts(id) ON DELETE RESTRICT,
      target_kind enum_customer_business_grants_target_kind NOT NULL,
      inquiry_id integer REFERENCES inquiries(id) ON DELETE RESTRICT,
      service_case_id integer REFERENCES service_cases(id) ON DELETE RESTRICT,
      capability enum_customer_business_grants_capability NOT NULL,
      revision numeric NOT NULL CHECK(revision>=1 AND revision=trunc(revision) AND revision<='9007199254740991'),
      updated_at timestamptz(3) NOT NULL DEFAULT now() CHECK(isfinite(updated_at)),
      created_at timestamptz(3) NOT NULL DEFAULT now() CHECK(isfinite(created_at)),
      CHECK ((target_kind='inquiry' AND inquiry_id IS NOT NULL AND service_case_id IS NULL AND capability='view')
        OR (target_kind='service-case' AND service_case_id IS NOT NULL AND inquiry_id IS NULL))
    );
    CREATE UNIQUE INDEX customer_business_grants_inquiry_unique ON customer_business_grants(customer_id,inquiry_id,capability);
    CREATE UNIQUE INDEX customer_business_grants_case_unique ON customer_business_grants(customer_id,service_case_id,capability);
    CREATE TABLE customer_access_cutovers (
      id serial PRIMARY KEY, customer_id integer NOT NULL UNIQUE REFERENCES customer_accounts(id) ON DELETE RESTRICT,
      revision numeric NOT NULL CHECK(revision>=1 AND revision=trunc(revision) AND revision<='9007199254740991'),
      kind enum_customer_access_cutovers_kind NOT NULL, applied_by_id integer REFERENCES staff(id) ON DELETE RESTRICT,
      applied_at timestamptz(3) NOT NULL CHECK(isfinite(applied_at)),
      baseline_digest varchar(64) NOT NULL CHECK(baseline_digest ~ '^[0-9a-f]{64}$'),
      coverage jsonb NOT NULL CHECK(jsonb_typeof(coverage)='array'),
      review_cases jsonb NOT NULL CHECK(jsonb_typeof(review_cases)='array'),
      updated_at timestamptz(3) NOT NULL DEFAULT now() CHECK(isfinite(updated_at)),
      created_at timestamptz(3) NOT NULL DEFAULT now() CHECK(isfinite(created_at)),
      CHECK((kind='import' AND applied_by_id IS NOT NULL)
        OR (kind='native' AND applied_by_id IS NULL AND coverage='[]'::jsonb AND review_cases='[]'::jsonb))
    );
    CREATE TABLE customer_grant_sources (
      id serial PRIMARY KEY, grant_id integer NOT NULL REFERENCES customer_business_grants(id) ON DELETE RESTRICT,
      kind enum_customer_grant_sources_kind NOT NULL,
      evidence varchar(2000) NOT NULL CHECK(customer_access_valid_evidence(evidence)),
      reason varchar(2000) NOT NULL CHECK(customer_access_valid_evidence(reason)),
      created_by_id integer NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
      granted_at timestamptz(3) NOT NULL CHECK(isfinite(granted_at)),
      crm_link_id integer REFERENCES crm_inquiry_links(id) ON DELETE RESTRICT,
      crm_link_revision numeric CHECK(crm_link_revision>=1 AND crm_link_revision=trunc(crm_link_revision) AND crm_link_revision<='9007199254740991'),
      legacy_link_id integer REFERENCES customer_inquiry_links(id) ON DELETE RESTRICT,
      cutover_id integer REFERENCES customer_access_cutovers(id) ON DELETE RESTRICT,
      revoked_by_id integer REFERENCES staff(id) ON DELETE RESTRICT, revoked_at timestamptz(3), revocation_reason varchar(2000),
      updated_at timestamptz(3) NOT NULL DEFAULT now() CHECK(isfinite(updated_at)),
      created_at timestamptz(3) NOT NULL DEFAULT now() CHECK(isfinite(created_at)),
      CHECK((kind='independent' AND crm_link_id IS NULL AND crm_link_revision IS NULL AND legacy_link_id IS NULL AND cutover_id IS NULL)
        OR (kind='crm-link' AND crm_link_id IS NOT NULL AND crm_link_revision IS NOT NULL AND legacy_link_id IS NULL AND cutover_id IS NULL)
        OR (kind='legacy-import' AND legacy_link_id IS NOT NULL AND cutover_id IS NOT NULL AND crm_link_id IS NULL AND crm_link_revision IS NULL)),
      CHECK((revoked_by_id IS NULL AND revoked_at IS NULL AND revocation_reason IS NULL)
        OR (revoked_by_id IS NOT NULL AND revoked_at IS NOT NULL AND isfinite(revoked_at)
          AND revocation_reason IS NOT NULL AND customer_access_valid_evidence(revocation_reason)))
    );
    CREATE INDEX customer_grant_sources_effective_idx ON customer_grant_sources(grant_id) WHERE revoked_at IS NULL;
    CREATE INDEX customer_grant_sources_crm_idx ON customer_grant_sources(crm_link_id,crm_link_revision);
    CREATE INDEX customer_grant_sources_legacy_idx ON customer_grant_sources(legacy_link_id);
    CREATE TABLE customer_access_receipts (
      id serial PRIMARY KEY, principal_kind enum_customer_access_receipts_principal_kind NOT NULL,
      staff_id integer REFERENCES staff(id) ON DELETE RESTRICT, customer_id integer REFERENCES customer_accounts(id) ON DELETE RESTRICT,
      operation_key varchar(36) NOT NULL CHECK(operation_key ~ '^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'),
      key varchar(100) NOT NULL UNIQUE, action varchar(40) NOT NULL CHECK(length(trim(action))>0),
      input_digest varchar(64) NOT NULL CHECK(input_digest ~ '^[0-9a-f]{64}$'), epoch varchar(64) NOT NULL CHECK(epoch ~ '^[0-9a-f]{64}$'),
      result jsonb NOT NULL CHECK(jsonb_typeof(result)='object'),
      updated_at timestamptz(3) NOT NULL DEFAULT now() CHECK(isfinite(updated_at)),
      created_at timestamptz(3) NOT NULL DEFAULT now() CHECK(isfinite(created_at)),
      CHECK((principal_kind='staff' AND staff_id IS NOT NULL AND customer_id IS NULL AND key='staff:'||staff_id::text||':'||operation_key)
        OR (principal_kind='customer' AND customer_id IS NOT NULL AND staff_id IS NULL AND key='customer:'||customer_id::text||':'||operation_key))
    );
  `);
}
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`
    LOCK TABLE customer_grant_sources,customer_business_grants,customer_access_cutovers,customer_access_receipts IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM customer_grant_sources) OR EXISTS(SELECT 1 FROM customer_business_grants)
      OR EXISTS(SELECT 1 FROM customer_access_cutovers) OR EXISTS(SELECT 1 FROM customer_access_receipts)
      THEN RAISE EXCEPTION 'Preserve customer business access history before rollback'; END IF; END $$;
    DROP TABLE customer_grant_sources,customer_business_grants,customer_access_cutovers,customer_access_receipts;
    DROP FUNCTION customer_access_valid_evidence(text);
    DROP TYPE enum_customer_grant_sources_kind,enum_customer_business_grants_target_kind,enum_customer_business_grants_capability,
      enum_customer_access_cutovers_kind,enum_customer_access_receipts_principal_kind;
  `);
}
