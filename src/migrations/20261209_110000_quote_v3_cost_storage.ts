import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`LOCK TABLE service_quotes IN SHARE ROW EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM service_quotes WHERE line_format=3) THEN
        RAISE EXCEPTION 'Existing format three requires forward private-row repair' USING ERRCODE='23514';
      END IF;
    END $$;
    CREATE TABLE service_quote_cost_snapshots (
      id serial PRIMARY KEY, quote_id integer NOT NULL REFERENCES service_quotes(id) ON DELETE RESTRICT,
      line_id varchar NOT NULL, cost_version_id integer REFERENCES catalog_cost_versions(id) ON DELETE RESTRICT,
      snapshot jsonb NOT NULL, definition jsonb,
      UNIQUE(quote_id,line_id),
      FOREIGN KEY(quote_id,line_id) REFERENCES service_quote_catalog_links(quote_id,line_id)
        ON DELETE RESTRICT DEFERRABLE INITIALLY DEFERRED,
      CHECK ((jsonb_typeof(snapshot)='object'
        AND snapshot ?& ARRAY['currency','unit','scopeRevision','completeness','costVersion','definitionDigest',
          'scenarioKey','unitCostMinor','lineCostMinor','missing']
        AND snapshot-ARRAY['currency','unit','scopeRevision','completeness','costVersion','definitionDigest',
          'scenarioKey','unitCostMinor','lineCostMinor','missing']='{}'::jsonb
        AND jsonb_typeof(snapshot->'missing')='array'
        AND ((snapshot->>'completeness'='unknown' AND cost_version_id IS NULL AND definition IS NULL
          AND snapshot->'costVersion'='null'::jsonb AND snapshot->'definitionDigest'='null'::jsonb
          AND snapshot->'scenarioKey'='null'::jsonb AND snapshot->'unitCostMinor'='null'::jsonb
          AND snapshot->'lineCostMinor'='null'::jsonb AND jsonb_array_length(snapshot->'missing') BETWEEN 1 AND 30)
        OR (snapshot->>'completeness'='complete' AND jsonb_typeof(snapshot->'costVersion')='number'
          AND cost_version_id=(snapshot->>'costVersion')::integer
          AND cost_version_id IS NOT NULL AND jsonb_typeof(definition)='object'
          AND snapshot->>'definitionDigest'~'^[a-f0-9]{64}$' AND snapshot->'missing'='[]'::jsonb
          AND jsonb_typeof(snapshot->'unitCostMinor')='number' AND jsonb_typeof(snapshot->'lineCostMinor')='number'
          AND (snapshot->>'unitCostMinor')::numeric BETWEEN 0 AND 1000000000
          AND (snapshot->>'lineCostMinor')::numeric BETWEEN 0 AND 1000000000
          AND (snapshot->>'unitCostMinor')::numeric=trunc((snapshot->>'unitCostMinor')::numeric)
          AND (snapshot->>'lineCostMinor')::numeric=trunc((snapshot->>'lineCostMinor')::numeric)))) IS TRUE)
    );
    CREATE FUNCTION quote_v3_cost_json(v jsonb, layout text DEFAULT 'definition') RETURNS text
      LANGUAGE plpgsql IMMUTABLE AS $$
    DECLARE
      keys text[];
      k text;
      part text;
      result text:='{';
    BEGIN
      IF jsonb_typeof(v)='number' THEN
        RETURN trim_scale((v#>>'{}')::numeric)::text;
      END IF;
      IF jsonb_typeof(v)<>'object' THEN
        RETURN v::text;
      END IF;
      keys:=CASE layout
        WHEN 'definition' THEN ARRAY['productKey','actionCode','teamID','currency','unit','validFrom','validUntil',
          'kind','scopeRevision','fulfillment','subjectType','subjectID','capabilityID','scenarioKey','labor','expenses']
        WHEN 'labor' THEN ARRAY['presale','preparation','travel-wait','onsite','aftercare']
        WHEN 'expenses' THEN ARRAY['supplier','transport','acquisition','other']
        WHEN 'phase' THEN ARRAY['minutes','hourlyMinor'] ELSE ARRAY['kind','minor','reason'] END;
      IF (v ?& keys AND v-keys='{}'::jsonb) IS NOT TRUE THEN
        RETURN NULL;
      END IF;
      FOREACH k IN ARRAY keys LOOP
        part:=quote_v3_cost_json(v->k,CASE WHEN layout='definition' THEN k
          WHEN layout='labor' THEN 'phase' ELSE 'expense' END);
        IF part IS NULL THEN
          RETURN NULL;
        END IF;
        result:=result||CASE WHEN result='{' THEN '' ELSE ',' END||to_json(k)::text||':'||part;
      END LOOP;
      RETURN result||'}';
    END $$;
    CREATE FUNCTION quote_v3_cost_total(d jsonb) RETURNS numeric LANGUAGE plpgsql IMMUTABLE AS $$
    DECLARE
      k text;
      part jsonb;
      total numeric:=0;
    BEGIN
      IF quote_v3_cost_json(d) IS NULL THEN
        RETURN NULL;
      END IF;
      FOREACH k IN ARRAY ARRAY['presale','preparation','travel-wait','onsite','aftercare'] LOOP
        part:=d->'labor'->k;
        IF (jsonb_typeof(part->'minutes')='number' AND jsonb_typeof(part->'hourlyMinor')='number'
          AND (part->>'minutes')::numeric BETWEEN 0 AND 100000
          AND (part->>'hourlyMinor')::numeric BETWEEN 0 AND 100000000
          AND (part->>'minutes')::numeric=trunc((part->>'minutes')::numeric)
          AND (part->>'hourlyMinor')::numeric=trunc((part->>'hourlyMinor')::numeric)) IS NOT TRUE THEN
          RETURN NULL;
        END IF;
        total:=total+ceil((part->>'minutes')::numeric*(part->>'hourlyMinor')::numeric/60);
      END LOOP;
      FOREACH k IN ARRAY ARRAY['supplier','transport','acquisition','other'] LOOP
        part:=d->'expenses'->k;
        IF (part->'reason'='null'::jsonb OR (jsonb_typeof(part->'reason')='string'
          AND length(part->>'reason')+regexp_count(part->>'reason',U&'[\\+010000-\\+10FFFF]')<=1000
          AND catalog_version_reason(left(part->>'reason',1))
          AND catalog_version_reason(right(part->>'reason',1)))) IS NOT TRUE THEN
          RETURN NULL;
        END IF;
        IF part->>'kind'='amount' AND jsonb_typeof(part->'minor')='number'
          AND (part->>'minor')::numeric BETWEEN 0 AND 1000000000
          AND (part->>'minor')::numeric=trunc((part->>'minor')::numeric) THEN
          total:=total+(part->>'minor')::numeric;
        ELSIF part->>'kind' IN ('included-in-supplier','not-applicable') AND part->'minor'='null'::jsonb
          AND jsonb_typeof(part->'reason')='string'
          AND (part->>'kind'<>'included-in-supplier' OR d->'expenses'->'supplier'->>'kind'='amount') THEN
          NULL;
        ELSE
          RETURN NULL;
        END IF;
      END LOOP;
      RETURN total;
    END $$;
    CREATE FUNCTION quote_v3_cost_history() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN
      IF TG_OP<>'INSERT' OR current_setting('hua.quote_v3_cost',true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Preserve trusted private cost history' USING ERRCODE='23514';
      END IF;
      IF EXISTS(SELECT 1 FROM jsonb_array_elements(NEW.snapshot->'missing') m
        WHERE jsonb_typeof(m)<>'string' OR (m#>>'{}')!~'^[a-z][a-zA-Z0-9.:-]{0,99}$')
        OR (SELECT count(*)<>count(DISTINCT m) FROM jsonb_array_elements(NEW.snapshot->'missing') m) THEN
        RAISE EXCEPTION 'Invalid cost missing codes' USING ERRCODE='23514';
      END IF;
      IF NOT EXISTS(SELECT 1 FROM service_quotes q
        JOIN service_quote_catalog_links r ON r.quote_id=q.id AND r.line_id=NEW.line_id
        CROSS JOIN LATERAL jsonb_array_elements(q.lines) l
        WHERE q.id=NEW.quote_id AND q.line_format=3 AND l->>'lineId'=NEW.line_id
          AND NEW.snapshot->>'currency'=q.currency AND NEW.snapshot->>'unit'=l->>'unit'
          AND NEW.snapshot->>'scopeRevision'=l->'priceSnapshot'->>'scopeRevision'
          AND (NEW.cost_version_id IS NULL OR EXISTS(SELECT 1 FROM catalog_cost_versions c
            WHERE c.id=NEW.cost_version_id AND c.definition=NEW.definition AND c.team_id=r.team_id
              AND jsonb_typeof(c.definition->'teamID')='number'
              AND jsonb_typeof(c.definition->'subjectID')='number'
              AND jsonb_typeof(c.definition->'capabilityID')='number'
              AND (c.definition->'validFrom'='null'::jsonb OR c.definition->>'validFrom'=
                to_char(c.valid_from AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
              AND (c.definition->'validUntil'='null'::jsonb OR c.definition->>'validUntil'=
                to_char(c.valid_until AT TIME ZONE 'UTC','YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'))
              AND NEW.snapshot->>'definitionDigest'=encode(sha256(convert_to(
                '["quote-cost-definition-v3",'||quote_v3_cost_json(c.definition)||']','UTF8')),'hex')
              AND c.product_key=l->>'productKey' AND c.action_code=l->>'actionCode'
              AND c.currency=q.currency AND c.unit=l->>'unit'
              AND c.scope_revision=l->'priceSnapshot'->>'scopeRevision'
              AND c.capability_id=r.capability_id AND c.staff_id IS NOT DISTINCT FROM r.staff_id
              AND c.provider_id IS NOT DISTINCT FROM r.provider_id
              AND c.definition->>'fulfillment'=l->>'fulfillment'
              AND c.scenario_key=NEW.snapshot->>'scenarioKey'
              AND quote_v3_cost_total(c.definition)=(NEW.snapshot->>'unitCostMinor')::numeric
              AND (NEW.snapshot->>'lineCostMinor')::numeric=
                (NEW.snapshot->>'unitCostMinor')::numeric*(l->>'quantity')::numeric))) THEN
        RAISE EXCEPTION 'Cost source or line mismatch' USING ERRCODE='23514';
      END IF;
      PERFORM set_config('hua.quote_v3_cost','off',true);
      RETURN NEW;
    END $$;
    CREATE TRIGGER quote_v3_cost_history BEFORE INSERT OR UPDATE OR DELETE ON service_quote_cost_snapshots
      FOR EACH ROW EXECUTE FUNCTION quote_v3_cost_history();
    CREATE TRIGGER quote_v3_cost_no_truncate BEFORE TRUNCATE ON service_quote_cost_snapshots
      FOR EACH STATEMENT EXECUTE FUNCTION quote_v3_cost_history();
    CREATE FUNCTION quote_v3_private_complete() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      q service_quotes%ROWTYPE;
      target integer;
    BEGIN
      IF TG_TABLE_NAME='service_quotes' THEN
        target:=NEW.id;
      ELSE
        target:=NEW.quote_id;
      END IF;
      SELECT * INTO q FROM service_quotes WHERE id=target AND line_format=3;
      IF NOT FOUND THEN
        RETURN NULL;
      END IF;
      IF jsonb_array_length(q.lines)<>(SELECT count(*) FROM service_quote_catalog_links WHERE quote_id=q.id)
        OR jsonb_array_length(q.lines)<>(SELECT count(*) FROM service_quote_cost_snapshots WHERE quote_id=q.id)
        OR EXISTS(SELECT 1 FROM jsonb_array_elements(q.lines) l
          WHERE NOT EXISTS(SELECT 1 FROM service_quote_cost_snapshots c
            JOIN service_quote_catalog_links r USING(quote_id,line_id)
            WHERE c.quote_id=q.id AND c.line_id=l->>'lineId'))
        OR (SELECT sum((snapshot->>'lineCostMinor')::numeric)
          FROM service_quote_cost_snapshots WHERE quote_id=q.id)>1000000000 THEN
        RAISE EXCEPTION 'Incomplete quote private rows or cost overflow' USING ERRCODE='23514';
      END IF;
      RETURN NULL;
    END $$;
    CREATE CONSTRAINT TRIGGER quote_v3_private_complete AFTER INSERT OR UPDATE ON service_quotes
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION quote_v3_private_complete();
    CREATE CONSTRAINT TRIGGER quote_v3_link_complete AFTER INSERT ON service_quote_catalog_links
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION quote_v3_private_complete();
    CREATE CONSTRAINT TRIGGER quote_v3_cost_complete AFTER INSERT ON service_quote_cost_snapshots
      DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION quote_v3_private_complete();`);
}
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`LOCK TABLE service_quotes IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM service_quotes WHERE line_format=3) THEN
        RAISE EXCEPTION 'Preserve private cost history before rollback';
      END IF;
    END $$;
    DROP TRIGGER quote_v3_private_complete ON service_quotes;
    DROP TRIGGER quote_v3_link_complete ON service_quote_catalog_links;
    DROP TABLE service_quote_cost_snapshots;
    DROP FUNCTION quote_v3_private_complete();
    DROP FUNCTION quote_v3_cost_history();
    DROP FUNCTION quote_v3_cost_total(jsonb);
    DROP FUNCTION quote_v3_cost_json(jsonb,text);`);
}
