import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = ["finance_grant_audits", "finance_grants", "finance_roster"];
const uuid = "^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$";

// Private SQL records only. There is deliberately no application path for provisioning the roster.
export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
  CREATE TABLE finance_roster(
    staff_id integer PRIMARY KEY REFERENCES staff(id) ON DELETE RESTRICT,
    person_id varchar NOT NULL CHECK(person_id ~ '${uuid}'),
    roster_ref varchar NOT NULL CHECK(roster_ref ~ '${uuid}'),
    team_id integer NOT NULL REFERENCES teams(id) ON DELETE RESTRICT,
    authority boolean NOT NULL DEFAULT false,
    provider_id integer REFERENCES providers(id) ON DELETE RESTRICT,
    UNIQUE(staff_id,team_id)
  );
  CREATE TABLE finance_grants(
    id serial PRIMARY KEY,
    actor_id integer NOT NULL, team_id integer NOT NULL,
    binding_id integer REFERENCES finance_staff_bindings(id) ON DELETE RESTRICT,
    customer_id integer REFERENCES customer_accounts(id) ON DELETE RESTRICT,
    case_id integer REFERENCES service_cases(id) ON DELETE RESTRICT,
    provider_id integer REFERENCES providers(id) ON DELETE RESTRICT,
    view_sources integer[] NOT NULL,
    command jsonb NOT NULL CHECK(jsonb_typeof(command)='object'),
    revision bigint NOT NULL CHECK(revision BETWEEN 1 AND 9007199254740991),
    revokes integer UNIQUE REFERENCES finance_grants(id) ON DELETE RESTRICT,
    FOREIGN KEY(actor_id,team_id) REFERENCES finance_roster(staff_id,team_id) ON DELETE RESTRICT,
    CHECK(num_nonnulls(binding_id,customer_id)=1),
    CHECK((customer_id IS NOT NULL)=(cardinality(view_sources)>0)),
    CHECK((command->>'action') IN ('bind-person','grant-staff','revoke-staff','grant-customer','revoke-customer')),
    CHECK((case_id IS NULL)=(command->>'action'='bind-person')),
    CHECK((revokes IS NOT NULL)=(command->>'action' IN ('revoke-staff','revoke-customer'))),
    CHECK((command->>'expectedActorID')::integer=actor_id),
    UNIQUE(id,actor_id)
  );
  CREATE UNIQUE INDEX finance_grant_staff_version ON finance_grants(binding_id,revision) WHERE case_id IS NOT NULL;
  CREATE UNIQUE INDEX finance_grant_customer_version ON finance_grants(customer_id,case_id,revision);
  CREATE UNIQUE INDEX finance_grant_bind_once ON finance_grants(binding_id) WHERE case_id IS NULL;
  CREATE UNIQUE INDEX finance_grant_key ON finance_grants(actor_id,(command->>'operationKey'));
  CREATE TABLE finance_grant_audits(
    grant_id integer PRIMARY KEY,actor_id integer NOT NULL,
    event_id integer NOT NULL UNIQUE REFERENCES finance_events(id) ON DELETE RESTRICT,
    FOREIGN KEY(grant_id,actor_id) REFERENCES finance_grants(id,actor_id) ON DELETE RESTRICT
  );
  CREATE FUNCTION finance_grant_complete() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF NOT EXISTS(SELECT 1 FROM public.finance_grant_audits a JOIN public.finance_events e ON e.id=a.event_id
      JOIN public.finance_receipts r ON r.event_id=e.id
      WHERE a.grant_id=NEW.id AND e.staff_id=NEW.actor_id AND e.operation_key=NEW.command->>'operationKey'
      AND e.action=NEW.command->>'action' AND r.object_id=coalesce(NEW.revokes,NEW.id) AND r.revision=NEW.revision) THEN
      RAISE EXCEPTION 'Missing grant audit' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END $$;
  CREATE CONSTRAINT TRIGGER finance_grant_complete AFTER INSERT ON finance_grants
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_grant_complete();
  ${tables
    .map(
      (t) => `CREATE TRIGGER finance_append BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE ON ${t}
    FOR EACH STATEMENT EXECUTE FUNCTION finance_storage_guard();`,
    )
    .join("\n")}
 `);
}
export async function down({ db }: MigrateDownArgs) {
  await db.execute(`LOCK TABLE ${tables.join(",")} IN ACCESS EXCLUSIVE MODE;
  DO $$ BEGIN IF EXISTS(SELECT 1 FROM finance_roster) OR EXISTS(SELECT 1 FROM finance_grants)
    OR EXISTS(SELECT 1 FROM finance_grant_audits) THEN
    RAISE EXCEPTION 'Preserve finance grants' USING ERRCODE='23514';
  END IF; END $$;
  DROP TABLE ${tables.join(",")};
  DROP FUNCTION finance_grant_complete();`);
}
