import { sql } from "@payloadcms/db-postgres";
import { CrmError } from "../../lib/crm";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { migrationOwner } from "./schema";
import { upgradeTime, checkTime } from "./time-schema";

function costOwner() {
  if (process.env.HUA_FINANCE_PURPOSE !== "finance-operating-cost")
    throw new CrmError("经营费用未开放", 503);
  return migrationOwner();
}
const tables = ["period_grants", "withdrawals", "lines", "bill_proofs", "events", "protections"];
// Period access and reviewed invoice lines are independently provisioned
// fixtures. The command cannot grant itself access or attest its own prices.
const indexes = `SELECT jsonb_agg(pg_get_indexdef(i.indexrelid) ORDER BY c.relname)
 FROM pg_index i JOIN pg_class c ON c.oid=i.indexrelid
 WHERE c.relnamespace='operating_cost'::regnamespace AND i.indisunique AND i.indisvalid AND i.indisready`;
const ddl = `
CREATE TABLE operating_cost.period_grants(
 id serial PRIMARY KEY,team_id integer NOT NULL,staff_id integer NOT NULL,
 channel text NOT NULL,month text NOT NULL,action text NOT NULL CHECK(action IN ('record-expense','detail')),
 FOREIGN KEY(staff_id,team_id) REFERENCES public.finance_roster(staff_id,team_id)
);
CREATE TABLE operating_cost.withdrawals(
 grant_id integer PRIMARY KEY REFERENCES operating_cost.period_grants(id)
);
CREATE TABLE operating_cost.lines(
 team_id integer NOT NULL,source_event integer NOT NULL CHECK(source_event>0),
 line_ref uuid NOT NULL,scope jsonb NOT NULL,fact jsonb NOT NULL,approved_by integer NOT NULL,
 PRIMARY KEY(team_id,source_event),UNIQUE(team_id,line_ref),
 FOREIGN KEY(approved_by,team_id) REFERENCES public.finance_roster(staff_id,team_id),
 CHECK(fact->>'lineRef' IS NOT NULL AND (fact->>'lineRef')::uuid=line_ref)
);
CREATE UNIQUE INDEX billing_event ON operating_cost.lines(team_id,((fact->'model'->>'billingRef')::uuid));
CREATE UNIQUE INDEX handoff_event ON operating_cost.lines(team_id,((fact->>'timeID')::integer));
CREATE TABLE operating_cost.bill_proofs(
 team_id integer NOT NULL,source_event integer NOT NULL,approved_by integer NOT NULL,
 evidence_ref uuid NOT NULL,amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 0 AND 1000000000),
 PRIMARY KEY(team_id,source_event),UNIQUE(team_id,evidence_ref),
 FOREIGN KEY(team_id,source_event) REFERENCES operating_cost.lines(team_id,source_event),
 FOREIGN KEY(approved_by,team_id) REFERENCES public.finance_roster(staff_id,team_id)
);
CREATE TABLE operating_cost.protections(
 singleton boolean PRIMARY KEY CHECK(singleton), definitions jsonb NOT NULL
);
CREATE TABLE operating_cost.events(
 source_version integer NOT NULL CHECK(source_version IN (1,2)),fact jsonb NOT NULL,
 id serial PRIMARY KEY,team_id integer NOT NULL,actor_id integer NOT NULL,
 grant_version integer NOT NULL CHECK(grant_version>0),
 operation_key uuid NOT NULL,input_digest text NOT NULL CHECK(input_digest~'^[0-9a-f]{64}$'),
 source_event integer NOT NULL,revision integer NOT NULL CHECK(revision>0),prior_id integer UNIQUE REFERENCES operating_cost.events(id),
 reason text NOT NULL CHECK(reason IN ('record','reverse')),evidence_ref uuid NOT NULL,
 occurred_at timestamptz NOT NULL,recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 business_day date GENERATED ALWAYS AS ((occurred_at AT TIME ZONE 'Asia/Shanghai')::date) STORED,
 CHECK((revision=1)=(prior_id IS NULL)),CHECK((reason='record')=(revision%2=1)),
 FOREIGN KEY(team_id,source_event) REFERENCES operating_cost.lines(team_id,source_event),
 FOREIGN KEY(actor_id,team_id) REFERENCES public.finance_roster(staff_id,team_id),
 UNIQUE(team_id,source_event,revision),UNIQUE(team_id,actor_id,operation_key)
);
INSERT INTO operating_cost.protections VALUES(true,(${indexes}));
${tables
  .map(
    (table) => `CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON operating_cost.${table} FOR EACH STATEMENT EXECUTE FUNCTION public.finance_storage_guard();`,
  )
  .join("\n")}
CREATE TRIGGER journal BEFORE INSERT ON operating_cost.events FOR EACH STATEMENT EXECUTE FUNCTION public.finance_storage_guard();
`;

export async function checkCost(tx: DeliveryContext) {
  const owner = costOwner();
  await checkTime(tx);
  const { rows } = await tx.query(sql`SELECT count(*)::int AS n FROM pg_class c
 JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_trigger t ON t.tgrelid=c.oid
 WHERE n.nspname='operating_cost' AND n.nspowner=c.relowner AND c.relowner::regrole::text=${owner}
 AND c.relname=ANY(${"{" + tables.join(",") + "}"}::text[])
 AND t.tgenabled='O' AND t.tgfoid='public.finance_storage_guard()'::regprocedure
 AND ((t.tgname='immutable' AND t.tgtype=58) OR (c.relname='events' AND t.tgname='journal' AND t.tgtype=6))
 AND EXISTS(SELECT FROM operating_cost.protections WHERE singleton AND definitions=(${sql.raw(indexes)}))
 AND EXISTS(SELECT FROM pg_constraint k WHERE k.conrelid='operating_cost.withdrawals'::regclass
 AND k.contype='f' AND k.convalidated AND NOT k.condeferrable
 AND pg_get_constraintdef(k.oid)='FOREIGN KEY (grant_id) REFERENCES operating_cost.period_grants(id)'
 AND NOT EXISTS(SELECT FROM pg_trigger f WHERE f.tgconstraint=k.oid AND f.tgenabled<>'O'))`);
  if (rows[0]?.n !== tables.length + 1) throw new CrmError("费用保护不可用", 503);
}

export async function upgradeCost(tx: DeliveryContext) {
  const owner = sql.identifier(costOwner());
  await upgradeTime(tx);
  const { rows } = await tx.query(sql`SELECT to_regnamespace('operating_cost') IS NULL AS fresh`);
  if (rows[0].fresh) {
    await tx.query(sql`CREATE SCHEMA operating_cost AUTHORIZATION ${owner}`);
    await tx.query(sql`SET LOCAL ROLE ${owner}`);
    await tx.query(sql.raw(ddl));
    await tx.query(sql`RESET ROLE`);
  }
  await checkCost(tx);
}
