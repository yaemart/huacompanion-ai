import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const actions = `'request-refund','agree-refund','request-refund-for-case','propose-refund','approve-refund','reject-refund',
  'propose-payable','approve-payable','dispute-payable','resolve-dispute','adjust-payable',
  'propose-settlement','approve-settlement','cancel-outflow','start-outflow','mark-outflow-unknown',
  'record-outflow','verify-outflow','fail-outflow','record-remittance-return','verify-remittance-return',
  'request-outflow-reversal','review-outflow-reversal'`;

function allowed(include: boolean) {
  return `ALTER TABLE finance_outflows DROP CONSTRAINT finance_outflows_action_check,
 ADD CONSTRAINT finance_outflows_action_check CHECK(action IN (${actions}${include ? ",'record-service-evidence'" : ""}));`;
}

export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
  ${allowed(true)}
  -- Amendment lines have their own delivery_items but no initial batch binding.
  CREATE UNIQUE INDEX finance_service_item_case ON delivery_items(id,service_case_id);
  ALTER TABLE finance_service_segments DROP CONSTRAINT finance_service_segments_item_id_case_id_fkey,
    ADD CONSTRAINT finance_service_item_fk FOREIGN KEY(item_id,case_id)
    REFERENCES delivery_items(id,service_case_id) ON DELETE RESTRICT;
  CREATE CONSTRAINT TRIGGER finance_service_complete AFTER INSERT ON finance_events
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.action='record-service-evidence')
    EXECUTE FUNCTION finance_outflow_complete();
  CREATE UNIQUE INDEX finance_service_predecessor ON finance_outflows
    ((command->>'segmentKey'),(command->>'previousDigest')) NULLS NOT DISTINCT
    WHERE action='record-service-evidence';
  CREATE UNIQUE INDEX finance_service_acceptance ON finance_service_segments(acceptance_digest);
 `);
}

export async function down({ db }: MigrateDownArgs) {
  await db.execute(`
 LOCK TABLE finance_outflows,finance_service_segments IN ACCESS EXCLUSIVE MODE;
 DO $$ BEGIN IF EXISTS(SELECT FROM finance_outflows WHERE action='record-service-evidence') THEN
 RAISE EXCEPTION 'Preserve service evidence' USING ERRCODE='23514';
 END IF; END $$;
 ALTER TABLE finance_service_segments DROP CONSTRAINT finance_service_item_fk,
   ADD CONSTRAINT finance_service_segments_item_id_case_id_fkey FOREIGN KEY(item_id,case_id)
   REFERENCES delivery_bindings(item_id,service_case_id) ON DELETE RESTRICT;
 DROP INDEX finance_service_item_case;
 DROP TRIGGER finance_service_complete ON finance_events;
 DROP INDEX finance_service_predecessor,finance_service_acceptance;
 ${allowed(false)}
 `);
}
