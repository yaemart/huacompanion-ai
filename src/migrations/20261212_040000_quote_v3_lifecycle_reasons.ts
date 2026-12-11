import type { MigrateUpArgs, MigrateDownArgs } from "@payloadcms/db-postgres";

export async function up({ db }: MigrateUpArgs): Promise<void> {
  await db.execute(`ALTER TABLE service_quote_v3_receipts ADD COLUMN intent_reason varchar(2000);
    ALTER TABLE service_quote_v3_receipts ADD CONSTRAINT quote_v3_intent_reason CHECK (
      intent_reason IS NULL OR (record->>'principalKind'='staff'
        AND record->>'action' IN ('withdraw','stage') AND length(btrim(intent_reason))>0
        AND intent_reason=btrim(intent_reason)));`);
}

export async function down({ db }: MigrateDownArgs): Promise<void> {
  await db.execute(`LOCK TABLE service_quote_v3_receipts IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN
      IF EXISTS(SELECT 1 FROM service_quote_v3_receipts WHERE intent_reason IS NOT NULL) THEN
        RAISE EXCEPTION 'Preserve private lifecycle reasons' USING ERRCODE='23514';
      END IF;
    END $$;
    ALTER TABLE service_quote_v3_receipts DROP COLUMN intent_reason;`);
}
