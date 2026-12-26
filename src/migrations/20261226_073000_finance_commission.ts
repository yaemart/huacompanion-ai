import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

// One approval may catch up several distinct, already verified refund events.
// Keep the original unique constraint on (payable_id,trigger_event,rule_version).
export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
 ALTER TABLE finance_payable_adjustments DROP CONSTRAINT finance_payable_adjustments_pkey,
 ADD CONSTRAINT finance_commission_events PRIMARY KEY(event_id,payable_id,trigger_event);
 CREATE UNIQUE INDEX finance_commission_decision ON finance_payables(source_key) WHERE kind='commission';
 `);
}

export async function down({ db }: MigrateDownArgs) {
  await db.execute(`
 DO $$ BEGIN
 IF EXISTS(SELECT FROM finance_outflows WHERE command->'basis'->>'kind'='commission' AND command->'basis' ? 'agreement')
 THEN RAISE EXCEPTION 'Cannot downgrade signed commission history' USING ERRCODE='23514';
 END IF;
 END $$;
 DROP INDEX finance_commission_decision;
 ALTER TABLE finance_payable_adjustments DROP CONSTRAINT finance_commission_events,
 ADD CONSTRAINT finance_payable_adjustments_pkey PRIMARY KEY(event_id,payable_id);
 `);
}
