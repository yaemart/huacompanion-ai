import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

// Keep the original journal checks on events. Extend only the transaction detail
// trigger, so recovered funds share the existing inbound reference namespace.
export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
 LOCK TABLE finance_outflows,finance_outflow_transactions IN ACCESS EXCLUSIVE MODE;
 CREATE UNIQUE INDEX finance_recovery_source ON finance_outflows ((command->>'sourceKey'))
   WHERE action='request-outflow-reversal';
 CREATE UNIQUE INDEX finance_one_recovery ON finance_outflows ((command->>'originalEventID'))
   WHERE action='review-outflow-reversal' AND command->>'decision'='approve';

 CREATE FUNCTION finance_recovery_complete() RETURNS trigger LANGUAGE plpgsql AS $$
 DECLARE o public.finance_outflows%ROWTYPE;
 BEGIN
   SELECT * INTO STRICT o FROM public.finance_outflows WHERE event_id=NEW.event_id;
   IF o.action='review-outflow-reversal' AND o.command->>'decision'='approve' THEN
     IF NOT EXISTS (
       SELECT FROM public.finance_outflow_transactions t
       JOIN public.finance_outflow_transactions paid ON paid.event_id=(o.command->>'originalEventID')::integer
       JOIN public.finance_outflows original ON original.event_id=paid.event_id
       JOIN public.finance_outflows request ON request.object_key=o.object_key
       WHERE t.event_id=o.event_id AND t.case_id=paid.case_id AND t.direction='inbound' AND paid.direction='outbound'
         AND original.object_key=o.object_key AND original.command->'hold'->>'kind'='refund'
         AND request.action='request-outflow-reversal' AND request.event_id<o.event_id
         AND request.command->>'sourceKey'=o.command->>'sourceKey'
         AND request.command->>'originalEventID'=o.command->>'originalEventID'
         AND t.evidence=(o.command->'evidence'->>'reference')::uuid
         AND (t.channel,t.merchant_account_id,t.currency,t.amount_minor)=(paid.channel,paid.merchant_account_id,paid.currency,paid.amount_minor)
     ) THEN RAISE EXCEPTION 'Missing refund recovery' USING ERRCODE='23514'; END IF;
   ELSIF TG_TABLE_NAME='finance_outflow_transactions' THEN
     IF o.action NOT IN ('verify-outflow','verify-remittance-return')
       OR (NEW.direction='outbound')<>(o.action='verify-outflow') THEN
       RAISE EXCEPTION 'Wrong transaction detail' USING ERRCODE='23514';
     END IF;
   END IF;
   RETURN NULL;
 END $$;
 DROP TRIGGER finance_outflow_complete ON finance_outflow_transactions;
 CREATE CONSTRAINT TRIGGER finance_outflow_complete AFTER INSERT ON finance_outflow_transactions
   DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_recovery_complete();
 CREATE CONSTRAINT TRIGGER finance_require_recovery AFTER INSERT ON finance_outflows
   DEFERRABLE INITIALLY DEFERRED FOR EACH ROW WHEN (NEW.action='review-outflow-reversal')
   EXECUTE FUNCTION finance_recovery_complete();
 `);
}

export async function down({ db }: MigrateDownArgs) {
  await db.execute(`
 LOCK TABLE finance_outflows,finance_outflow_transactions IN ACCESS EXCLUSIVE MODE;
 DO $$ BEGIN IF EXISTS(SELECT FROM finance_outflows WHERE action IN ('request-outflow-reversal','review-outflow-reversal')) THEN
   RAISE EXCEPTION 'Preserve refund recovery history' USING ERRCODE='23514';
 END IF; END $$;
 DROP TRIGGER finance_require_recovery ON finance_outflows;
 DROP TRIGGER finance_outflow_complete ON finance_outflow_transactions;
 DROP FUNCTION finance_recovery_complete();
 DROP INDEX finance_one_recovery,finance_recovery_source;
 CREATE CONSTRAINT TRIGGER finance_outflow_complete AFTER INSERT ON finance_outflow_transactions
   DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION finance_outflow_complete();
 `);
}
