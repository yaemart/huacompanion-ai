import { sql } from "@payloadcms/db-postgres";
import { CrmError } from "../../lib/crm";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { migrationOwner } from "./schema";
import { upgradeOperating } from "./upgrade";

export const capabilities = [
  "record-time",
  "record-expense",
  "approve",
  "reconcile",
  "correct-attribution",
  "summary",
  "detail",
  "export",
] as const;

function accessOwner() {
  if (
    process.env.HUA_FINANCE_PURPOSE !== "finance-operating-access" &&
    process.env.HUA_FINANCE_PURPOSE !== "finance-operating-time" &&
    process.env.HUA_FINANCE_PURPOSE !== "finance-operating-cost"
  )
    throw new CrmError("经营授权未开放", 503);
  return migrationOwner();
}

// Only the isolated administrator provisions explicit grants and review subjects.
// Revocation is terminal for this version. Regranting creates a new identity.
const tables = ["grants", "revocations", "review_sources"];
const definition = `
CREATE TABLE operating_access.grants(
 id serial PRIMARY KEY,
 staff_id integer NOT NULL, team_id integer NOT NULL,
 finance_grant_id integer REFERENCES public.finance_grants(id),
 case_id integer NOT NULL REFERENCES public.service_cases(id),
 client_id integer NOT NULL REFERENCES public.crm_clients(id),
 payer_ref uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('${capabilities.join("','")}')),
 FOREIGN KEY(staff_id,team_id) REFERENCES public.finance_roster(staff_id,team_id)
);
CREATE TABLE operating_access.revocations(
 grant_id integer PRIMARY KEY REFERENCES operating_access.grants(id),
 recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE TABLE operating_access.review_sources(
 request_id uuid PRIMARY KEY, team_id integer NOT NULL,
 case_id integer NOT NULL REFERENCES public.service_cases(id),
 client_id integer NOT NULL REFERENCES public.crm_clients(id),
 payer_ref uuid NOT NULL, author_id integer NOT NULL, subject_id integer NOT NULL,
 FOREIGN KEY(author_id,team_id) REFERENCES public.finance_roster(staff_id,team_id),
 FOREIGN KEY(subject_id,team_id) REFERENCES public.finance_roster(staff_id,team_id)
);
${tables
  .map(
    (table) => `CREATE TRIGGER immutable BEFORE UPDATE OR DELETE OR TRUNCATE
 ON operating_access.${table} FOR EACH STATEMENT EXECUTE FUNCTION public.finance_storage_guard();`,
  )
  .join("\n")}
`;

export async function checkAccessSchema(tx: DeliveryContext) {
  const owner = accessOwner();
  const { rows } = await tx.query(sql`SELECT count(*)::int AS n
   FROM pg_class c JOIN pg_trigger t ON t.tgrelid=c.oid
   JOIN pg_namespace n ON n.oid=c.relnamespace
   WHERE n.nspname='operating_access' AND n.nspowner=c.relowner AND c.relowner::regrole::text=${owner}
    AND c.relname IN ('grants','revocations','review_sources')
    AND t.tgname='immutable' AND t.tgenabled='O' AND t.tgtype=58
    AND EXISTS(SELECT FROM pg_constraint k
     WHERE k.conrelid='operating_access.revocations'::regclass AND k.contype='f'
       AND k.convalidated AND NOT k.condeferrable
       AND pg_get_constraintdef(k.oid)='FOREIGN KEY (grant_id) REFERENCES operating_access.grants(id)'
       AND NOT EXISTS(SELECT FROM pg_trigger f WHERE f.tgconstraint=k.oid AND f.tgenabled<>'O'))
    AND t.tgfoid='public.finance_storage_guard()'::regprocedure`);
  if (rows[0]?.n !== 3) throw new CrmError("经营授权存储无法核实", 503);
}

export async function upgradeOperatingAccess(tx: DeliveryContext) {
  const role = sql.identifier(accessOwner());
  await upgradeOperating(tx);
  const { rows } = await tx.query(sql`SELECT to_regnamespace('operating_access') IS NULL AS fresh`);
  if (rows[0].fresh) {
    await tx.query(sql`CREATE SCHEMA operating_access AUTHORIZATION ${role}`);
    await tx.query(
      sql`GRANT REFERENCES ON public.service_cases,public.crm_clients,public.finance_grants TO ${role}`,
    );
    await tx.query(sql`SET LOCAL ROLE ${role}`);
    await tx.query(sql.raw(definition));
    await tx.query(sql`RESET ROLE`);
  }
  await checkAccessSchema(tx);
}
