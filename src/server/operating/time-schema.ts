import { sql } from "@payloadcms/db-postgres";
import { CrmError } from "../../lib/crm";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { upgradeOperatingAccess } from "./access-schema";
import { migrationOwner } from "./schema";

function timeOwner() {
  if (
    process.env.HUA_FINANCE_PURPOSE !== "finance-operating-time" &&
    process.env.HUA_FINANCE_PURPOSE !== "finance-operating-cost"
  )
    throw new CrmError("经营工时未开放", 503);
  return migrationOwner();
}
const tables = ["presales_grants", "withdrawals", "rates", "conversions", "segments", "entries"];
// A private, pre-provisioned schedule and budget. Nothing in a time command
// can set prices, grant access, or assign an inquiry to a payer.
const ddl = `
CREATE SEQUENCE operating_time.timeline AS integer;
CREATE TABLE operating_time.presales_grants(
 id serial PRIMARY KEY,
 inquiry_id integer NOT NULL REFERENCES public.inquiries(id),
 staff_id integer NOT NULL,team_id integer NOT NULL,
 FOREIGN KEY(staff_id,team_id) REFERENCES public.finance_roster(staff_id,team_id)
);
CREATE TABLE operating_time.withdrawals(
 grant_id integer PRIMARY KEY REFERENCES operating_time.presales_grants(id)
);
CREATE TABLE operating_time.rates(
 id serial PRIMARY KEY,team_id integer NOT NULL,staff_id integer NOT NULL,role text NOT NULL,
 version integer NOT NULL CHECK(version>0),
 valid_from timestamptz NOT NULL,valid_until timestamptz,
 currency text NOT NULL CHECK(currency IN ('CNY','USD','EUR','GBP','AED')),
 numerator bigint NOT NULL CHECK(numerator>0),denominator bigint NOT NULL CHECK(denominator>0),
 rounding text NOT NULL CHECK(rounding IN ('half-up','half-even')),
 grouping text NOT NULL CHECK(grouping='day-segment'),
 approved_by integer NOT NULL CHECK(approved_by<>staff_id),
 FOREIGN KEY(staff_id,team_id) REFERENCES public.finance_roster(staff_id,team_id),
 FOREIGN KEY(approved_by,team_id) REFERENCES public.finance_roster(staff_id,team_id),
 CHECK(valid_until IS NULL OR valid_until>valid_from),
 CHECK(date_trunc('minute',valid_from)=valid_from AND date_trunc('minute',valid_until)=valid_until),
 UNIQUE(team_id,staff_id,role,version)
);
CREATE TABLE operating_time.conversions(
 id integer NOT NULL DEFAULT nextval('operating_time.timeline'),
 inquiry_id integer PRIMARY KEY REFERENCES public.inquiries(id),
 actor_id integer NOT NULL,grant_version integer NOT NULL CHECK(grant_version>0),
 operation_key uuid NOT NULL,input_digest text NOT NULL,evidence_ref uuid NOT NULL,
 occurred_at timestamptz NOT NULL,original_time text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),UNIQUE(team_id,actor_id,operation_key),
 FOREIGN KEY(actor_id,team_id) REFERENCES public.finance_roster(staff_id,team_id),
 case_id integer NOT NULL UNIQUE REFERENCES public.service_cases(id),
 team_id integer NOT NULL REFERENCES public.teams(id),
 client_id integer NOT NULL REFERENCES public.crm_clients(id),payer_ref uuid NOT NULL
);
CREATE TABLE operating_time.segments(
 id integer NOT NULL DEFAULT nextval('operating_time.timeline'),
 segment_key uuid PRIMARY KEY,item_id integer NOT NULL,case_id integer NOT NULL,
 team_id integer NOT NULL REFERENCES public.teams(id),
 client_id integer NOT NULL REFERENCES public.crm_clients(id),payer_ref uuid NOT NULL,
 budget_minutes integer CHECK(budget_minutes>=0),
 FOREIGN KEY(item_id,case_id) REFERENCES public.delivery_bindings(item_id,service_case_id)
);
-- Keep the request receipt, audit evidence, signed minute change and
-- immutable per-day breakdown in the same append-only row.
CREATE TABLE operating_time.entries(
 id integer PRIMARY KEY DEFAULT nextval('operating_time.timeline'),
 team_id integer NOT NULL,staff_id integer NOT NULL,role text NOT NULL,
 FOREIGN KEY(staff_id,team_id) REFERENCES public.finance_roster(staff_id,team_id),
 grant_kind text NOT NULL CHECK(grant_kind IN ('inquiry','case')),
 grant_version integer NOT NULL CHECK(grant_version>0),
 operation_key uuid NOT NULL,input_digest text NOT NULL CHECK(input_digest~'^[0-9a-f]{64}$'),
 source_event integer NOT NULL CHECK(source_event>0),revision integer NOT NULL CHECK(revision>0),
 prior_id integer UNIQUE REFERENCES operating_time.entries(id),
 CHECK((revision=1)=(prior_id IS NULL)),
 inquiry_id integer REFERENCES public.inquiries(id),segment_key uuid REFERENCES operating_time.segments(segment_key),
 CHECK(num_nonnulls(inquiry_id,segment_key)=1),
 occurred_at timestamptz NOT NULL,original_time text NOT NULL,
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 minutes integer NOT NULL CHECK(minutes BETWEEN 0 AND 1440),
 delta_minutes integer NOT NULL CHECK(delta_minutes BETWEEN -1440 AND 1440),
 stage text NOT NULL CHECK(stage IN ('presales','preparation','travel-wait','onsite','aftercare')),
 coordination boolean NOT NULL,founder boolean NOT NULL,rework boolean NOT NULL,
 reason text NOT NULL CHECK(reason IN ('record','correct','reverse')),evidence_ref uuid NOT NULL,
 CHECK((reason='reverse')=(minutes=0)),CHECK((reason='record')=(revision=1)),
 breakdown jsonb NOT NULL CHECK(jsonb_typeof(breakdown)='array'),
 UNIQUE(team_id,staff_id,operation_key),UNIQUE(team_id,source_event,revision)
);
CREATE VIEW operating_time.slices AS
 SELECT e.id AS event_id,s.* FROM operating_time.entries e CROSS JOIN LATERAL
 jsonb_to_recordset(e.breakdown) AS s(day date,minutes integer,rate_version integer,rate_id integer);
${tables
  .map(
    (table) => `CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON operating_time.${table} FOR EACH STATEMENT EXECUTE FUNCTION public.finance_storage_guard();`,
  )
  .join("\n")}
CREATE TRIGGER journal BEFORE INSERT ON operating_time.conversions FOR EACH STATEMENT
 EXECUTE FUNCTION public.finance_storage_guard();
CREATE TRIGGER journal BEFORE INSERT ON operating_time.entries FOR EACH STATEMENT
 EXECUTE FUNCTION public.finance_storage_guard();
`;

export async function checkTime(tx: DeliveryContext) {
  const owner = timeOwner();
  const { rows } = await tx.query(sql`SELECT count(*)::int AS n FROM pg_class c
  JOIN pg_trigger t ON t.tgrelid=c.oid JOIN pg_namespace n ON n.oid=c.relnamespace
  WHERE n.nspname='operating_time' AND n.nspowner=c.relowner AND c.relowner::regrole::text=${owner}
   AND c.relname=ANY(${"{" + tables.join(",") + "}"}::text[])
   AND EXISTS(SELECT FROM pg_constraint k
     WHERE k.conrelid='operating_time.withdrawals'::regclass AND k.contype='f'
       AND k.convalidated AND NOT k.condeferrable
       AND pg_get_constraintdef(k.oid)='FOREIGN KEY (grant_id) REFERENCES operating_time.presales_grants(id)'
       AND NOT EXISTS(SELECT FROM pg_trigger f WHERE f.tgconstraint=k.oid AND f.tgenabled<>'O'))
   AND t.tgenabled='O' AND t.tgfoid='public.finance_storage_guard()'::regprocedure
   AND ((t.tgname='immutable' AND t.tgtype=58)
     OR (c.relname IN ('entries','conversions') AND t.tgname='journal' AND t.tgtype=6))`);
  if (rows[0]?.n !== tables.length + 2) throw new CrmError("经营工时保护不可用", 503);
}

export async function upgradeTime(tx: DeliveryContext) {
  const role = sql.identifier(timeOwner());
  await upgradeOperatingAccess(tx);
  const { rows } = await tx.query(sql`SELECT to_regnamespace('operating_time') IS NULL AS fresh`);
  if (rows[0].fresh) {
    await tx.query(sql`CREATE SCHEMA operating_time AUTHORIZATION ${role}`);
    await tx.query(sql`GRANT REFERENCES ON public.inquiries,public.delivery_bindings TO ${role}`);
    await tx.query(sql`SET LOCAL ROLE ${role}`);
    await tx.query(sql.raw(ddl));
    await tx.query(sql`RESET ROLE`);
  }
  await checkTime(tx);
}
