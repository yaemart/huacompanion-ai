import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = ["finance_allocations", "finance_allocation_batches"];

export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
    ALTER TABLE finance_payment_assignments ADD CONSTRAINT finance_allocation_source
      UNIQUE(root_id,payment_id,case_id,terms_id);
    CREATE TABLE finance_allocation_batches(
      id serial PRIMARY KEY, batch_key uuid NOT NULL UNIQUE,
      root_id integer NOT NULL,payment_id integer NOT NULL,case_id integer NOT NULL,terms_id integer NOT NULL,
      FOREIGN KEY(root_id,payment_id,case_id,terms_id)
        REFERENCES finance_payment_assignments(root_id,payment_id,case_id,terms_id),
      payment_revision integer NOT NULL CHECK(payment_revision>2), UNIQUE(payment_id,payment_revision),
      event_id integer UNIQUE NOT NULL REFERENCES finance_events(id),
      command jsonb NOT NULL CHECK((command->>'action'='allocate') IS TRUE)
    );
    CREATE INDEX finance_allocations_by_contract ON finance_allocation_batches(case_id,terms_id,id);
    CREATE TABLE finance_allocations(
      source_detail_id uuid PRIMARY KEY, batch_id integer NOT NULL REFERENCES finance_allocation_batches(id),
      ordinal integer NOT NULL CHECK(ordinal>0), UNIQUE(batch_id,ordinal),
      item_id integer REFERENCES delivery_bindings(item_id), line_id uuid NOT NULL, installment_id uuid NOT NULL,
      amount_minor bigint NOT NULL CHECK(amount_minor BETWEEN 1 AND 1000000000)
    );
    ${tables
      .map(
        (t) => `CREATE TRIGGER finance_append BEFORE INSERT OR UPDATE OR DELETE OR TRUNCATE
      ON ${t} FOR EACH STATEMENT EXECUTE FUNCTION finance_storage_guard();`,
      )
      .join("\n")}
  `);
}
export async function down({ db }: MigrateDownArgs) {
  await db.execute(`LOCK TABLE ${tables.join(",")} IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF ${tables.map((t) => `EXISTS(SELECT 1 FROM ${t})`).join(" OR ")} THEN
      RAISE EXCEPTION 'Preserve finance allocations' USING ERRCODE='23514';
    END IF; END $$;
    DROP TABLE ${tables.join(",")};
    ALTER TABLE finance_payment_assignments DROP CONSTRAINT finance_allocation_source;`);
}
