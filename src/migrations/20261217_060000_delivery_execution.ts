import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

// A resumed item still refers to its *old* booking until a new reservation is made.
// Preserve the original cut-off even when the resume command arrives much later.
function phases(enabled: boolean) {
  return `
  ALTER TABLE delivery_arrangements DROP CONSTRAINT delivery_arrangements_phase_check,
    ADD CHECK(phase IN ('reserved','confirmed','in-progress','released','paused'${enabled ? ",'delivered','pending'" : ""}));
  ALTER TABLE delivery_resource_events DROP CONSTRAINT delivery_resource_events_action_check,
    ADD CHECK(action IN ('capacity','reserve','confirm','start','release'${enabled ? ",'work','pause','resume'" : ""}));
  CREATE OR REPLACE VIEW delivery_resource_usage AS
    SELECT w.pool_id,a.item_id,a.reservation_id,a.starts_at,a.phase,a.expires_at,
      CASE WHEN a.phase='released' THEN a.starts_at
        ${
          enabled
            ? `WHEN a.phase='pending' THEN (
          SELECT greatest(t.starts_at,least(t.ends_at,t.recorded_at)) FROM delivery_arrangements t
          WHERE t.reservation_id=a.reservation_id AND t.phase='paused' ORDER BY t.revision DESC LIMIT 1)
        WHEN a.phase='delivered' THEN greatest(a.starts_at,least(a.ends_at,a.recorded_at))`
            : ""
        }
        WHEN a.phase='paused' THEN greatest(a.starts_at,least(a.ends_at,a.recorded_at))
        ELSE a.ends_at END ends_at
    FROM delivery_resource_slots s JOIN delivery_capacity_windows w ON w.id=s.window_id
    JOIN LATERAL (SELECT * FROM delivery_arrangements WHERE reservation_id=s.reservation_id
      ORDER BY revision DESC LIMIT 1) a ON true;`;
}
export async function up({ db }: MigrateUpArgs) {
  await db.execute(`${phases(true)}
 CREATE TABLE delivery_closures(
   service_case_id integer PRIMARY KEY REFERENCES service_cases(id), batch_id integer NOT NULL UNIQUE,
   FOREIGN KEY(batch_id,service_case_id) REFERENCES delivery_batches(id,service_case_id),
   staff_id integer NOT NULL REFERENCES staff(id), operation_key uuid NOT NULL, UNIQUE(staff_id,operation_key),
   stage text NOT NULL CHECK(stage IN ('completed','cancelled')), aftercare text NOT NULL CHECK(length(btrim(aftercare))>0),
   digest text NOT NULL, progress_digest text NOT NULL, signature text NOT NULL, recorded_at timestamptz(3) NOT NULL
 );
 CREATE TRIGGER delivery_write BEFORE INSERT OR UPDATE OR DELETE ON delivery_closures
 FOR EACH ROW EXECUTE FUNCTION delivery_storage_guard();
 CREATE TRIGGER delivery_truncate BEFORE TRUNCATE ON delivery_closures FOR EACH STATEMENT EXECUTE FUNCTION delivery_storage_guard();
 `);
}
export async function down({ db }: MigrateDownArgs) {
  await db.execute(`LOCK TABLE delivery_closures,delivery_arrangements,delivery_resource_events IN ACCESS EXCLUSIVE MODE;
 DO $$ BEGIN IF EXISTS(SELECT 1 FROM delivery_closures)
 OR EXISTS(SELECT 1 FROM delivery_resource_events WHERE action IN ('work','pause','resume')) THEN
 RAISE EXCEPTION 'Preserve delivery history' USING ERRCODE='23514'; END IF; END $$;
 DROP TABLE delivery_closures;
 ${phases(false)}`);
}
