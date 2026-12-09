import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`ALTER TABLE service_quotes
    ADD COLUMN contract_schema numeric,
    ADD COLUMN contract_fingerprint varchar(64),
    ADD COLUMN terms_revision varchar(64),
    ADD COLUMN terms_source jsonb,
    ADD CONSTRAINT quote_v3_metadata CHECK (
      (line_format IS DISTINCT FROM 3 AND contract_schema IS NULL AND contract_fingerprint IS NULL
        AND terms_revision IS NULL AND terms_source IS NULL)
      OR (line_format=3 AND contract_schema=3 AND contract_fingerprint~'^[a-f0-9]{64}$'
        AND terms_revision~'^[a-f0-9]{64}$' AND jsonb_typeof(terms_source)='object'
        AND internal_cost_minor IS NULL AND jsonb_typeof(lines)='array'
        AND jsonb_array_length(lines) BETWEEN 1 AND 30
        AND total_minor BETWEEN 0 AND 1000000000 AND total_minor=trunc(total_minor)) IS TRUE
    );
    CREATE TABLE service_quote_catalog_links (
      id serial PRIMARY KEY, quote_id integer NOT NULL REFERENCES service_quotes(id) ON DELETE RESTRICT,
      line_id varchar NOT NULL, team_id integer NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
      price_id integer NOT NULL REFERENCES catalog_price_versions(id) ON DELETE RESTRICT,
      capability_id integer NOT NULL REFERENCES provider_capabilities(id) ON DELETE RESTRICT,
      staff_id integer REFERENCES staff(id) ON DELETE RESTRICT,
      provider_id integer REFERENCES providers(id) ON DELETE RESTRICT,
      definition jsonb NOT NULL,
      UNIQUE(quote_id,line_id),
      CHECK((jsonb_typeof(definition)='object' AND price_id=(definition->>'priceID')::integer
        AND capability_id=(definition->>'capabilityID')::integer
        AND ((definition->>'subjectType'='staff' AND staff_id=(definition->>'subjectID')::integer AND provider_id IS NULL)
          OR (definition->>'subjectType'='provider' AND provider_id=(definition->>'subjectID')::integer AND staff_id IS NULL))) IS TRUE)
    );
    CREATE FUNCTION quote_v3_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_TABLE_NAME='service_quote_catalog_links' THEN
        IF TG_OP<>'INSERT' OR current_setting('hua.quote_v3_link',true) IS DISTINCT FROM 'on' THEN
          RAISE EXCEPTION 'Preserve trusted catalog links' USING ERRCODE='23514';
        END IF;
        IF NOT EXISTS(SELECT 1 FROM service_quotes q JOIN service_cases c ON c.id=q.service_case_id
          JOIN inquiries i ON i.id=c.inquiry_id
          JOIN catalog_price_versions p ON p.id=NEW.price_id AND p.team_id=NEW.team_id
          JOIN provider_capabilities cap ON cap.id=NEW.capability_id AND cap.team_id=NEW.team_id
          CROSS JOIN LATERAL jsonb_array_elements(q.lines) l
          WHERE q.id=NEW.quote_id AND q.line_format=3 AND i.team_id=NEW.team_id AND l->>'lineId'=NEW.line_id
            AND p.version::text=l->'priceSnapshot'->>'version' AND p.version::text=NEW.definition->>'priceVersion'
            AND p.revision::text=NEW.definition->>'priceRevision'
            AND p.product_key=l->>'productKey' AND p.action_code=l->>'actionCode'
            AND p.currency=q.currency AND p.unit=l->>'unit'
            AND cap.product_key=l->>'productKey' AND cap.action_code=l->>'actionCode'
            AND cap.subject_type::text=NEW.definition->>'subjectType'
            AND cap.staff_id IS NOT DISTINCT FROM NEW.staff_id AND cap.provider_id IS NOT DISTINCT FROM NEW.provider_id) THEN
          RAISE EXCEPTION 'Catalog link scope or target mismatch' USING ERRCODE='23514';
        END IF;
        PERFORM set_config('hua.quote_v3_link','off',true);
        RETURN NEW;
      END IF;
      IF TG_OP='TRUNCATE' THEN
        IF EXISTS(SELECT 1 FROM service_quotes WHERE line_format=3) THEN
          RAISE EXCEPTION 'Preserve format three contracts' USING ERRCODE='23514';
        END IF;
        RETURN NULL;
      END IF;
      IF TG_OP='DELETE' THEN
        IF OLD.line_format=3 THEN
          RAISE EXCEPTION 'Preserve format three contracts' USING ERRCODE='23514';
        END IF;
        RETURN OLD;
      END IF;
      IF NEW.line_format IS NOT NULL AND NEW.line_format NOT IN (1,2,3)
        AND (TG_OP='INSERT' OR NEW.line_format IS DISTINCT FROM OLD.line_format) THEN
        RAISE EXCEPTION 'Invalid quote line format' USING ERRCODE='23514';
      END IF;
      IF TG_OP='UPDATE' AND OLD.line_format=3 THEN
        IF current_setting('hua.quote_v3_write',true) IS DISTINCT FROM 'on'
          OR (to_jsonb(NEW)-ARRAY['status','sent_at','confirmed_at','confirmed_by_id','review_status',
            'reviewed_by_id','reviewed_at','review_reason','updated_at'])
            IS DISTINCT FROM (to_jsonb(OLD)-ARRAY['status','sent_at','confirmed_at','confirmed_by_id','review_status',
            'reviewed_by_id','reviewed_at','review_reason','updated_at']) THEN
          RAISE EXCEPTION 'Format three contract is immutable' USING ERRCODE='23514';
        END IF;
        PERFORM set_config('hua.quote_v3_write','off',true);
      ELSIF NEW.line_format=3 THEN
        IF TG_OP<>'INSERT' OR NEW.status<>'draft'
          OR current_setting('hua.quote_v3_write',true) IS DISTINCT FROM 'on'
          OR current_setting('hua.quote_v3_reserved_id',true) IS DISTINCT FROM NEW.id::text THEN
          RAISE EXCEPTION 'Trusted reserved ID required' USING ERRCODE='23514';
        END IF;
        PERFORM set_config('hua.quote_v3_write','off',true);
        PERFORM set_config('hua.quote_v3_reserved_id','',true);
      END IF;
      RETURN NEW;
    END $$;
    CREATE TRIGGER quote_v3_history BEFORE INSERT OR UPDATE OR DELETE ON service_quotes
      FOR EACH ROW EXECUTE FUNCTION quote_v3_history();
    CREATE TRIGGER quote_v3_no_truncate BEFORE TRUNCATE ON service_quotes
      FOR EACH STATEMENT EXECUTE FUNCTION quote_v3_history();
    CREATE TRIGGER quote_v3_link_history BEFORE INSERT OR UPDATE OR DELETE ON service_quote_catalog_links
      FOR EACH ROW EXECUTE FUNCTION quote_v3_history();
    CREATE TRIGGER quote_v3_link_no_truncate BEFORE TRUNCATE ON service_quote_catalog_links
      FOR EACH STATEMENT EXECUTE FUNCTION quote_v3_history();`);
}
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`LOCK TABLE service_quotes IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM service_quotes WHERE line_format=3) THEN
      RAISE EXCEPTION 'Preserve format three contracts before rollback';
        END IF;
    END $$;
    DROP TRIGGER quote_v3_history ON service_quotes;
    DROP TRIGGER quote_v3_no_truncate ON service_quotes;
    DROP TABLE service_quote_catalog_links;
    DROP FUNCTION quote_v3_history();
    ALTER TABLE service_quotes DROP CONSTRAINT quote_v3_metadata,
      DROP COLUMN contract_schema, DROP COLUMN contract_fingerprint,
      DROP COLUMN terms_revision, DROP COLUMN terms_source;`);
}
