import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
export async function up({ db }: MigrateUpArgs): Promise<void> {
  // Generate PostgreSQL's visibility class from the pinned Node Unicode contract.
  const unicode = Array.from({ length: 0x110000 }, (_, n) =>
    n > 0 && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : "",
  ).join("");
  const hidden = [
    ...unicode.matchAll(/[\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\s\u2800]+/gu),
  ]
    .map((m) => {
      const chars = [...m[0]];
      return [chars[0], chars.at(-1)!]
        .map((c) => "\\+" + c.codePointAt(0)!.toString(16).padStart(6, "0"))
        .join("-");
    })
    .join("");
  await db.execute(`LOCK TABLE service_quotes IN SHARE ROW EXCLUSIVE MODE;
    CREATE FUNCTION quote_v3_evidence_text(v jsonb) RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
      SELECT jsonb_typeof(v)='string' AND length(v#>>'{}')+
        regexp_count(v#>>'{}',U&'[\\+010000-\\+10FFFF]') BETWEEN 1 AND 2000
        AND catalog_version_reason(left(v#>>'{}',1)) AND catalog_version_reason(right(v#>>'{}',1))
        AND (v#>>'{}') COLLATE "C" !~ U&'^[${hidden}]*$' $$;
    CREATE FUNCTION quote_v3_evidence_json(v jsonb, layout text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
    DECLARE
      keys text[];
      k text;
      part text;
      result text:='{';
    BEGIN
      IF layout IN ('reference','responsibilitySources','cost','execution','undertaking','contracting',
        'payee','aftercare','huaCommitment') AND jsonb_typeof(v) IS DISTINCT FROM 'object'
        OR layout='collectionBeneficiary' AND v<>'null'::jsonb AND jsonb_typeof(v)<>'object' THEN
        RETURN NULL;
      END IF;
      IF jsonb_typeof(v)='number' THEN
        RETURN trim_scale((v#>>'{}')::numeric)::text;
      END IF;
      IF jsonb_typeof(v)='array' THEN
        RETURN (SELECT '['||coalesce(string_agg(x::text,',' ORDER BY x::text COLLATE "C"),'')||']'
          FROM jsonb_array_elements(v) x);
      END IF;
      IF jsonb_typeof(v)<>'object' THEN
        RETURN v::text;
      END IF;
      keys:=CASE layout
        WHEN 'reference' THEN ARRAY['priceID','priceVersion','priceRevision','priceDefinitionDigest','capabilityID',
          'capabilityDefinitionDigest','subjectType','subjectID','responsibilitySources','adjustmentReason',
          'collectionReason','collectionBeneficiary']
        WHEN 'responsibilitySources' THEN ARRAY['execution','undertaking','contracting','payee','aftercare','huaCommitment']
        WHEN 'cost' THEN ARRAY['currency','unit','scopeRevision','completeness','costVersion','definitionDigest',
          'scenarioKey','unitCostMinor','lineCostMinor','missing']
        ELSE CASE WHEN v->>'kind' IN ('staff','provider') THEN ARRAY['kind','id','basisRef'] ELSE ARRAY['kind','basisRef'] END END;
      IF (v ?& keys AND v-keys='{}'::jsonb) IS NOT TRUE THEN
        RETURN NULL;
      END IF;
      IF 'basisRef'=ANY(keys) AND (v->>'kind' IN ('staff','provider','company','manual')
        AND (NOT v ? 'id' OR jsonb_typeof(v->'id')='number' AND v->>'id'~'^[1-9][0-9]*$'
          AND (v->>'id')::numeric<=2147483647)) IS NOT TRUE THEN
        RETURN NULL;
      END IF;
      IF layout='reference' AND (v->'responsibilitySources'->'execution'->'id'=v->'subjectID'
        AND v->'responsibilitySources'->'execution'->'kind'=v->'subjectType'
        AND NOT EXISTS(SELECT 1 FROM jsonb_each(v) f WHERE
          f.key IN ('priceID','priceVersion','priceRevision','capabilityID','subjectID') AND jsonb_typeof(f.value)<>'number'
          OR f.key IN ('priceDefinitionDigest','capabilityDefinitionDigest')
            AND (jsonb_typeof(f.value)<>'string' OR f.value#>>'{}'!~'^[a-f0-9]{64}$'))) IS NOT TRUE THEN
        RETURN NULL;
      END IF;
      FOREACH k IN ARRAY keys LOOP
        IF k IN ('basisRef','adjustmentReason','collectionReason') AND NOT(k<>'basisRef' AND v->k='null'::jsonb)
          AND quote_v3_evidence_text(v->k) IS NOT TRUE THEN
          RETURN NULL;
        END IF;
        part:=quote_v3_evidence_json(v->k,k);
        IF part IS NULL THEN
          RETURN NULL;
        END IF;
        result:=result||CASE WHEN result='{' THEN '' ELSE ',' END||to_json(k)::text||':'||part;
      END LOOP;
      RETURN result||'}';
    END $$;
    CREATE FUNCTION quote_v3_evidence_state(target integer) RETURNS jsonb LANGUAGE plpgsql STABLE AS $$
    DECLARE
      q service_quotes%ROWTYPE;
      private_lines text;
      costs text;
      team integer;
      required jsonb;
    BEGIN
      SELECT * INTO q FROM service_quotes WHERE id=target AND line_format=3;
      SELECT min(r.team_id),string_agg('{"lineId":'||(l->'lineId')::text||',"reference":'||
        quote_v3_evidence_json(r.definition,'reference')||',"cost":'||quote_v3_evidence_json(c.snapshot,'cost')||'}',',' ORDER BY ord),
        string_agg('['||(l->'lineId')::text||','||quote_v3_evidence_json(c.snapshot,'cost')||']',',' ORDER BY ord),
        jsonb_build_object('responsibility',jsonb_agg(l->'lineId' ORDER BY l->>'lineId' COLLATE "C"),
          'priceAdjustment',coalesce(jsonb_agg(l->'lineId' ORDER BY l->>'lineId' COLLATE "C") FILTER(WHERE l->'adjustment'<>'null'::jsonb),'[]'),
          'collection',coalesce(jsonb_agg(l->'lineId' ORDER BY l->>'lineId' COLLATE "C")
            FILTER(WHERE l->'paymentArrangement'->>'kind'='hua-collects-for-third-party'),'[]'),
          'unknownCost',coalesce(jsonb_agg(l->'lineId' ORDER BY l->>'lineId' COLLATE "C")
            FILTER(WHERE c.snapshot->>'completeness'='unknown'),'[]'))
        INTO team,private_lines,costs,required FROM jsonb_array_elements(q.lines) WITH ORDINALITY a(l,ord)
        JOIN service_quote_catalog_links r ON r.quote_id=q.id AND r.line_id=l->>'lineId'
        JOIN service_quote_cost_snapshots c ON c.quote_id=r.quote_id AND c.line_id=r.line_id
        HAVING count(*)=jsonb_array_length(q.lines) AND count(DISTINCT l->>'lineId')=count(*)
          AND bool_and(quote_v3_evidence_json(r.definition,'reference') IS NOT NULL
            AND quote_v3_evidence_json(c.snapshot,'cost') IS NOT NULL
            AND NOT EXISTS(SELECT 1 FROM jsonb_each(CASE WHEN jsonb_typeof(r.definition->'responsibilitySources')='object'
              THEN r.definition->'responsibilitySources' ELSE '{}'::jsonb END) role
              WHERE role.value->'kind' IS DISTINCT FROM l->'responsibilitySnapshot'->role.key->'kind'));
      RETURN jsonb_build_object('teamID',team,'lines',('['||private_lines||']')::jsonb,
        'privateIntentDigest',encode(sha256(convert_to('["quote-private-intent-v3",'||
        to_json(q.contract_fingerprint)::text||','||team::text||',['||private_lines||']]','UTF8')),'hex'),
        'costDigest',encode(sha256(convert_to('["quote-cost-snapshots-v3",['||costs||']]','UTF8')),'hex'),'required',required);
    END $$;
    DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM service_quotes q WHERE line_format=3 AND
        (review_status IN ('approved','rejected') OR status IN ('sent','accepted')
        OR jsonb_array_length(lines)<>(SELECT count(*) FROM service_quote_catalog_links WHERE quote_id=q.id)
        OR jsonb_array_length(lines)<>(SELECT count(*) FROM service_quote_cost_snapshots WHERE quote_id=q.id)
        OR quote_v3_evidence_state(q.id)->>'privateIntentDigest' IS NULL)) THEN
        RAISE EXCEPTION 'Existing quote requires forward evidence repair' USING ERRCODE='23514';
      END IF;
    END $$;
    CREATE TABLE service_quote_v3_review_proofs (
      id serial PRIMARY KEY, quote_id integer NOT NULL REFERENCES service_quotes(id) ON DELETE RESTRICT,
      review_event_id integer NOT NULL REFERENCES service_events(id) ON DELETE RESTRICT,
      reviewer_id integer NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
      record jsonb NOT NULL, UNIQUE(quote_id,review_event_id)
    );
    CREATE TABLE service_quote_v3_receipts (
      id serial PRIMARY KEY, service_case_id integer NOT NULL REFERENCES service_cases(id) ON DELETE RESTRICT,
      quote_id integer REFERENCES service_quotes(id) ON DELETE RESTRICT,
      event_id integer NOT NULL REFERENCES service_events(id) ON DELETE RESTRICT,
      staff_id integer REFERENCES staff(id) ON DELETE RESTRICT,
      customer_id integer REFERENCES customer_accounts(id) ON DELETE RESTRICT,
      operation_key varchar NOT NULL, record jsonb NOT NULL,
      UNIQUE(staff_id,operation_key), UNIQUE(customer_id,operation_key)
    );
    CREATE FUNCTION quote_v3_evidence_history() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      q service_quotes%ROWTYPE;
      e service_events%ROWTYPE;
      r jsonb;
      s jsonb;
      keys text[];
      k text;
      actor integer;
      case_id integer;
      admin boolean;
    BEGIN
      IF TG_TABLE_NAME='service_events' THEN
        IF EXISTS(SELECT 1 FROM service_quote_v3_review_proofs WHERE review_event_id=OLD.id)
          OR EXISTS(SELECT 1 FROM service_quote_v3_receipts WHERE event_id=OLD.id) THEN
          RAISE EXCEPTION 'Preserve evidence event anchor' USING ERRCODE='23514';
        END IF;
        IF TG_OP='DELETE' THEN
          RETURN OLD;
        END IF;
        RETURN NEW;
      END IF;
      IF TG_OP<>'INSERT' OR current_setting('hua.quote_v3_evidence',true) IS DISTINCT FROM 'on' THEN
        RAISE EXCEPTION 'Preserve trusted quote evidence' USING ERRCODE='23514';
      END IF;
      r:=NEW.record;
      IF EXISTS(SELECT 1 FROM jsonb_each(r) f WHERE f.key IN ('decision','reason','publicFingerprint',
        'privateIntentDigest','costDigest','signature','protocolDomain','principalKind','action',
        'inputDigest','epoch','resultDigest') AND jsonb_typeof(f.value)<>'string') THEN
        RAISE EXCEPTION 'Invalid evidence text type' USING ERRCODE='23514';
      END IF;
      SELECT * INTO q FROM service_quotes WHERE id=NEW.quote_id AND line_format=3;
      IF TG_TABLE_NAME='service_quote_v3_review_proofs' THEN
        actor:=NEW.reviewer_id;
        case_id:=q.service_case_id;
        SELECT * INTO e FROM service_events WHERE id=NEW.review_event_id FOR UPDATE;
        s:=quote_v3_evidence_state(q.id);
        keys:=ARRAY['decision','selfReview','reason','publicFingerprint','privateIntentDigest','costDigest','required','confirmed','signature'];
        SELECT st.role='admin' OR EXISTS(SELECT 1 FROM staff_additional_roles WHERE parent_id=st.id AND value='admin')
          INTO admin FROM staff st WHERE st.id=actor AND st.active IS DISTINCT FROM false;
        IF (r->>'decision' IN ('approved','rejected') AND jsonb_typeof(r->'selfReview')='boolean'
          AND (r->>'selfReview')::boolean=(actor=q.created_by_id) AND (actor<>q.created_by_id OR admin)
          AND quote_v3_evidence_text(r->'reason') AND r->>'signature'~'^[a-f0-9]{64}$'
          AND r->>'publicFingerprint'=q.contract_fingerprint AND r->>'privateIntentDigest'=s->>'privateIntentDigest'
          AND r->>'costDigest'=s->>'costDigest' AND r->'required'=s->'required'
          AND e.action='review' AND e.detail->>'code'=r->>'decision' AND e.reason IS NULL
          AND e.actor_id=actor AND e.customer_id IS NULL
          AND e.dedupe~('^quote-v3:staff:'||actor||':[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$')) IS NOT TRUE THEN
          RAISE EXCEPTION 'Review proof binding mismatch' USING ERRCODE='23514';
        END IF;
        FOREACH k IN ARRAY ARRAY['responsibility','priceAdjustment','collection','unknownCost'] LOOP
          IF (jsonb_typeof(r->'confirmed'->k)='array' AND (r->'required'->k) @> (r->'confirmed'->k)
            AND (r->>'decision'='rejected' OR r->'confirmed'->k=r->'required'->k)) IS NOT TRUE
            OR (SELECT count(*)<>count(DISTINCT x) FROM jsonb_array_elements(r->'confirmed'->k) x) THEN
            RAISE EXCEPTION 'Review confirmations mismatch' USING ERRCODE='23514';
          END IF;
        END LOOP;
        IF (r->'confirmed')-ARRAY['responsibility','priceAdjustment','collection','unknownCost']<>'{}'::jsonb THEN
          RAISE EXCEPTION 'Review confirmations keys mismatch' USING ERRCODE='23514';
        END IF;
      ELSE
        actor:=NEW.staff_id;
        case_id:=NEW.service_case_id;
        SELECT * INTO e FROM service_events WHERE id=NEW.event_id FOR UPDATE;
        keys:=ARRAY['protocolDomain','principalKind','principalID','action','inputDigest','epoch','resultDigest','result'];
        IF (r->>'protocolDomain'='quote-v3' AND r->>'action'=e.action
          AND r->>'action' IN ('quote','submit-review','review','send','withdraw','stage','confirm')
          AND (e.action<>'quote' OR q.created_by_id=actor)
          AND jsonb_typeof(r->'principalID')='number'
          AND ((r->>'principalKind'='staff' AND actor IS NOT NULL AND NEW.customer_id IS NULL
            AND (r->>'principalID')::numeric=actor AND e.actor_id=actor AND e.customer_id IS NULL AND e.action<>'confirm')
          OR (r->>'principalKind'='customer' AND actor IS NULL AND NEW.customer_id=e.customer_id
            AND (r->>'principalID')::numeric=NEW.customer_id AND e.actor_id IS NULL AND e.action='confirm'))
          AND NEW.operation_key~'^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$'
          AND e.dedupe='quote-v3:'||(r->>'principalKind')||':'||(r->>'principalID')||':'||NEW.operation_key
          AND r->>'inputDigest'~'^[a-f0-9]{64}$' AND r->>'epoch'~'^[a-f0-9]{64}$'
          AND r->>'resultDigest'~'^[a-f0-9]{64}$' AND jsonb_typeof(r->'result')='object'
          AND r->'result'->'case'=to_jsonb(case_id) AND r->'result'->'eventID'=to_jsonb(e.id)
          AND ((e.action='stage' AND NEW.quote_id IS NULL AND r->'result'->'quote'='null'::jsonb
            AND r->'result'->'quoteRevision'='null'::jsonb)
          OR (e.action<>'stage' AND q.id IS NOT NULL AND q.service_case_id=case_id
            AND r->'result'->'quote'=to_jsonb(q.id) AND r->'result'->'quoteRevision'=to_jsonb(q.revision)))
          AND (e.action<>'confirm' OR r->'result'->>'fingerprint'=q.contract_fingerprint)
          AND (r->'result')-ARRAY['case','quote','quoteRevision','eventID',
            CASE WHEN e.action='confirm' THEN 'fingerprint' ELSE 'eventID' END]='{}'::jsonb
          AND (e.action<>'review' OR EXISTS(SELECT 1 FROM service_quote_v3_review_proofs
            WHERE quote_id=q.id AND review_event_id=e.id AND reviewer_id=actor))) IS NOT TRUE THEN
          RAISE EXCEPTION 'Receipt binding mismatch' USING ERRCODE='23514';
        END IF;
      END IF;
      IF (jsonb_typeof(r)='object' AND r ?& keys AND r-keys='{}'::jsonb AND e.service_case_id=case_id AND e.reason IS NULL
        AND e.detail ?& ARRAY['protocol','quote','quoteRevision','contractFingerprint','code']
        AND e.detail-ARRAY['protocol','quote','quoteRevision','contractFingerprint','code']='{}'::jsonb
        AND e.detail->>'protocol'='quote-v3'
        AND ((e.action='stage' AND e.detail->>'code' IN ('discovery','quoting','paused','cancelled'))
          OR e.detail->>'code'=CASE e.action WHEN 'quote' THEN 'saved' WHEN 'submit-review' THEN 'pending'
            WHEN 'review' THEN r->>'decision' WHEN 'send' THEN 'sent' WHEN 'withdraw' THEN 'withdrawn'
            WHEN 'confirm' THEN 'accepted' END OR (e.action='review' AND e.detail->>'code' IN ('approved','rejected')))
        AND e.detail->'quote'=coalesce(to_jsonb(q.id),'null'::jsonb)
        AND e.detail->'quoteRevision'=coalesce(to_jsonb(q.revision),'null'::jsonb)
        AND e.detail->'contractFingerprint'=coalesce(to_jsonb(q.contract_fingerprint),'null'::jsonb)
        AND EXISTS(SELECT 1 FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id
          WHERE c.id=case_id AND (q.id IS NULL OR NOT EXISTS(SELECT 1 FROM service_quote_catalog_links
            WHERE quote_id=q.id AND team_id IS DISTINCT FROM i.team_id))
          AND (actor IS NULL OR EXISTS(SELECT 1 FROM staff st WHERE st.id=actor AND st.active IS DISTINCT FROM false
            AND ((st.role='admin' OR EXISTS(SELECT 1 FROM staff_additional_roles WHERE parent_id=st.id AND value='admin'))
            OR (st.team_id=i.team_id AND (st.role IN ('manager','operations') OR EXISTS(
              SELECT 1 FROM staff_additional_roles WHERE parent_id=st.id AND value IN ('manager','operations'))))))))
        AND (TG_TABLE_NAME<>'service_quote_v3_review_proofs' OR admin OR EXISTS(SELECT 1 FROM staff st
          WHERE st.id=actor AND (st.role='manager' OR EXISTS(SELECT 1 FROM staff_additional_roles WHERE parent_id=st.id AND value='manager')))))
        IS NOT TRUE THEN
        RAISE EXCEPTION 'Evidence scope or public event mismatch' USING ERRCODE='23514';
      END IF;
      PERFORM set_config('hua.quote_v3_evidence','off',true);
      RETURN NEW;
    END $$;
    CREATE TRIGGER quote_v3_evidence_event BEFORE UPDATE OR DELETE ON service_events
      FOR EACH ROW EXECUTE FUNCTION quote_v3_evidence_history();`);
  for (const table of ["service_quote_v3_review_proofs", "service_quote_v3_receipts"])
    await db.execute(`CREATE TRIGGER quote_v3_evidence_history BEFORE INSERT OR UPDATE OR DELETE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION quote_v3_evidence_history();
      CREATE TRIGGER quote_v3_evidence_no_truncate BEFORE TRUNCATE ON ${table}
        FOR EACH STATEMENT EXECUTE FUNCTION quote_v3_evidence_history();`);
}
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`LOCK TABLE service_quotes IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM service_quote_v3_review_proofs) OR EXISTS(SELECT 1 FROM service_quote_v3_receipts) THEN
        RAISE EXCEPTION 'Preserve quote evidence before rollback';
      END IF;
    END $$;
    DROP TRIGGER quote_v3_evidence_event ON service_events;
    DROP TABLE service_quote_v3_receipts,service_quote_v3_review_proofs;
    DROP FUNCTION quote_v3_evidence_history(),quote_v3_evidence_state(integer),quote_v3_evidence_json(jsonb,text),quote_v3_evidence_text(jsonb);`);
}
