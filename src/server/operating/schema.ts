import { sql } from "@payloadcms/db-postgres";
import { financeRunID } from "../../../scripts/lib/finance-target.mjs";
import { CrmError } from "../../lib/crm";
import type { DeliveryContext } from "../delivery/resource-transaction";

export function migrationOwner() {
  if (process.env.HUA_FINANCE_PURPOSE !== "finance-operating-storage") {
    throw new CrmError("经营存储未开放", 503);
  }
  return "hua_op_" + financeRunID();
}

// The existing P3b guard checks the run, ledger version and transaction locks.
// The extra guard binds the write to an operating transaction and its team.
const tables = ["events", "receipts", "audit"];
const identity = "team_id,actor_id,operation_key,input_digest";
const link = `
  event_id integer PRIMARY KEY,
  team_id integer NOT NULL, actor_id integer NOT NULL, operation_key uuid NOT NULL,
  input_digest text NOT NULL,
  FOREIGN KEY(event_id,${identity}) REFERENCES operating.events(id,${identity})`;

export const schemaV1 = `
CREATE TABLE operating.release (
  singleton boolean PRIMARY KEY DEFAULT true CHECK(singleton),
  version integer NOT NULL, writable boolean NOT NULL
);
INSERT INTO operating.release(version,writable) VALUES (1,true);

CREATE TABLE operating.events (
  id serial PRIMARY KEY,
  team_id integer NOT NULL REFERENCES public.teams(id),
  actor_id integer NOT NULL REFERENCES public.staff(id),
  operation_key uuid NOT NULL,
  input_digest text NOT NULL CHECK(input_digest ~ '^[a-f0-9]{64}$'),
  source_type text NOT NULL CHECK(source_type='finance-outflow'),
  source_event integer NOT NULL,
  purpose text NOT NULL CHECK(length(purpose)>0),
  source_version integer NOT NULL CHECK(source_version>0),
  case_id integer NOT NULL,
  cutoff timestamptz NOT NULL,
  source_upper integer NOT NULL CHECK(source_upper>=source_event),
  rules_digest text NOT NULL CHECK(rules_digest ~ '^[a-f0-9]{64}$'),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  UNIQUE(team_id,actor_id,operation_key),
  UNIQUE(team_id,source_type,source_event,purpose,source_version),
  UNIQUE(id,${identity}),
  FOREIGN KEY(source_event,case_id) REFERENCES public.finance_outflows(event_id,case_id)
);
CREATE TABLE operating.receipts (
  ${link}, result_version integer NOT NULL CHECK(result_version=1)
);
CREATE TABLE operating.audit (
  ${link}, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
ALTER TABLE operating.events
  ADD FOREIGN KEY(id) REFERENCES operating.receipts(event_id) DEFERRABLE INITIALLY DEFERRED,
  ADD FOREIGN KEY(id) REFERENCES operating.audit(event_id) DEFERRABLE INITIALLY DEFERRED;

CREATE FUNCTION operating.scope_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.team_id::text IS DISTINCT FROM current_setting('hua.operating_team',true)
    OR NEW.actor_id::text IS DISTINCT FROM current_setting('hua.operating_actor',true)
    OR NOT EXISTS (SELECT FROM operating.release WHERE version=1 AND writable)
  THEN RAISE EXCEPTION 'Operating scope unavailable' USING ERRCODE='42501'; END IF;
  PERFORM 1 FROM public.service_cases c JOIN public.inquiries i ON i.id=c.inquiry_id
    WHERE c.id=NEW.case_id AND i.team_id=NEW.team_id FOR SHARE OF c,i;
  IF NOT FOUND THEN RAISE EXCEPTION 'Operating case mismatch' USING ERRCODE='23503'; END IF;
  PERFORM 1 FROM public.finance_outflows o JOIN public.finance_events e ON e.id=o.event_id
    WHERE o.event_id=NEW.source_event AND o.case_id=NEW.case_id
      AND o.action=NEW.purpose AND o.revision=NEW.source_version AND e.occurred_at<=NEW.cutoff;
  IF NOT FOUND THEN RAISE EXCEPTION 'Operating source mismatch' USING ERRCODE='23503'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER operating_scope BEFORE INSERT ON operating.events
  FOR EACH ROW EXECUTE FUNCTION operating.scope_guard();
${tables
  .map(
    (table) => `
CREATE TRIGGER operating_append BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
  ON operating.${table} FOR EACH STATEMENT EXECUTE FUNCTION public.finance_storage_guard();`,
  )
  .join("\n")}
`;

export async function checkOperatingVersion(ctx: DeliveryContext, writing: boolean) {
  const owner = migrationOwner();
  const { rows } = await ctx.query(sql`SELECT version,writable FROM operating.release
    WHERE singleton AND (SELECT nspowner::regrole::text FROM pg_namespace WHERE nspname='operating')=${owner}
    AND EXISTS(SELECT FROM pg_roles WHERE rolname=${owner} AND NOT rolcanlogin AND NOT rolsuper)
    AND (SELECT count(*) FROM pg_constraint
      WHERE connamespace='operating'::regnamespace AND contype='f' AND convalidated)=7
    AND NOT EXISTS(SELECT FROM pg_trigger t JOIN pg_class c ON c.oid=t.tgrelid
      WHERE c.relnamespace='operating'::regnamespace AND t.tgisinternal AND t.tgenabled<>'O')
    AND (SELECT count(*) FROM pg_class c JOIN pg_trigger t ON t.tgrelid=c.oid
      WHERE c.relnamespace='operating'::regnamespace AND c.relowner::regrole::text=${owner}
      AND c.relname IN ('events','receipts','audit') AND t.tgenabled='O'
      AND t.tgname='operating_append' AND t.tgfoid='public.finance_storage_guard()'::regprocedure)=3
    AND EXISTS(SELECT FROM pg_trigger WHERE tgrelid='operating.events'::regclass
      AND tgname='operating_scope' AND tgenabled='O' AND tgfoid='operating.scope_guard()'::regprocedure)
    ${writing ? sql`FOR SHARE` : sql``}`);
  if (rows.length !== 1 || rows[0].version !== 1 || (writing && rows[0].writable !== true)) {
    throw new CrmError("经营存储版本或写入状态无法核实", 503);
  }
}
