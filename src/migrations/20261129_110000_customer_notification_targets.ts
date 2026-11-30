import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";
export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`
    ALTER TABLE workflow_events ADD COLUMN service_case_id integer REFERENCES service_cases(id) ON DELETE RESTRICT;
    ALTER TABLE workflow_customer_notifications ADD COLUMN service_case_id integer REFERENCES service_cases(id) ON DELETE RESTRICT;
    CREATE INDEX workflow_events_service_case_idx ON workflow_events(service_case_id);
    CREATE INDEX workflow_customer_notifications_service_case_idx ON workflow_customer_notifications(service_case_id);
  `);
}
export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`
    LOCK TABLE workflow_events,workflow_customer_notifications IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM workflow_events WHERE service_case_id IS NOT NULL)
      OR EXISTS(SELECT 1 FROM workflow_customer_notifications WHERE service_case_id IS NOT NULL)
      THEN RAISE EXCEPTION 'Preserve scoped notification history before rollback'; END IF; END $$;
    DROP INDEX workflow_events_service_case_idx;
    DROP INDEX workflow_customer_notifications_service_case_idx;
    ALTER TABLE workflow_events DROP COLUMN service_case_id;
    ALTER TABLE workflow_customer_notifications DROP COLUMN service_case_id;
  `);
}
