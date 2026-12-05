import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`ALTER TABLE catalog_version_events DROP CONSTRAINT catalog_version_events_action_check;
    ALTER TABLE catalog_version_events ADD CONSTRAINT catalog_version_events_action_check
      CHECK(action IN ('create-draft','revise-draft','submit','reject','retire','approve'));`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`LOCK TABLE catalog_version_events IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF EXISTS(SELECT 1 FROM catalog_version_events WHERE action='approve') THEN
      RAISE EXCEPTION 'Preserve catalog approval receipts before rollback'; END IF; END $$;
    ALTER TABLE catalog_version_events DROP CONSTRAINT catalog_version_events_action_check;
    ALTER TABLE catalog_version_events ADD CONSTRAINT catalog_version_events_action_check
      CHECK(action IN ('create-draft','revise-draft','submit','reject','retire'));`);
}
