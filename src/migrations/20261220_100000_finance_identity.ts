import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const uuid = "^[a-f0-9]{8}-[a-f0-9]{4}-[1-8][a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$";

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`
    ALTER TYPE public.enum_staff_role ADD VALUE 'finance';
    ALTER TYPE public.enum_staff_additional_roles ADD VALUE 'finance';
    CREATE TABLE finance_staff_bindings (
      id serial PRIMARY KEY,
      staff_id integer NOT NULL UNIQUE REFERENCES staff(id) ON DELETE RESTRICT,
      person_id varchar NOT NULL CHECK(person_id ~ '${uuid}'),
      roster_ref varchar NOT NULL CHECK(roster_ref ~ '${uuid}'),
      bound_by_id integer NOT NULL REFERENCES staff(id) ON DELETE RESTRICT,
      occurred_at timestamptz NOT NULL DEFAULT now(),
      CHECK(staff_id<>bound_by_id)
    );
    CREATE INDEX finance_staff_person ON finance_staff_bindings(person_id);
    CREATE TRIGGER finance_append BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
      ON finance_staff_bindings FOR EACH STATEMENT EXECUTE FUNCTION finance_storage_guard();
  `);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  // PG15 cannot remove an enum label. Preserve the predecessor's order and default.
  await db.execute(`
    LOCK TABLE staff,staff_additional_roles,finance_staff_bindings IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM finance_staff_bindings) OR EXISTS(SELECT 1 FROM staff WHERE role::text='finance')
        OR EXISTS(SELECT 1 FROM staff_additional_roles WHERE value::text='finance') THEN
        RAISE EXCEPTION 'Preserve finance identities' USING ERRCODE='23514';
      END IF;
    END $$;
    DROP TABLE finance_staff_bindings;
    ALTER TYPE public.enum_staff_role RENAME TO enum_staff_role_with_finance;
    CREATE TYPE public.enum_staff_role AS ENUM ('admin','manager','reviewer','operations','editor');
    ALTER TABLE staff ALTER COLUMN role DROP DEFAULT;
    ALTER TABLE staff ALTER COLUMN role TYPE public.enum_staff_role USING role::text::public.enum_staff_role;
    ALTER TABLE staff ALTER COLUMN role SET DEFAULT 'editor';
    DROP TYPE public.enum_staff_role_with_finance;
    ALTER TYPE public.enum_staff_additional_roles RENAME TO enum_staff_additional_roles_with_finance;
    CREATE TYPE public.enum_staff_additional_roles AS ENUM ('admin','manager','operations','editor','reviewer');
    ALTER TABLE staff_additional_roles ALTER COLUMN value TYPE public.enum_staff_additional_roles USING value::text::public.enum_staff_additional_roles;
    DROP TYPE public.enum_staff_additional_roles_with_finance;
  `);
}
