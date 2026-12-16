import type { MigrateDownArgs, MigrateUpArgs } from "@payloadcms/db-postgres";

const tables = [
  "delivery_resource_pools",
  "delivery_capacity_windows",
  "delivery_resource_requirements",
  "delivery_arrangements",
  "delivery_resource_slots",
  "delivery_resource_events",
];

export async function up({ db }: MigrateUpArgs) {
  await db.execute(`
    CREATE TABLE delivery_resource_pools(
      id serial PRIMARY KEY, team_id integer NOT NULL REFERENCES teams(id),
      staff_id integer UNIQUE REFERENCES staff(id), provider_id integer UNIQUE REFERENCES providers(id),
      name text NOT NULL, CHECK(num_nonnulls(staff_id,provider_id)=1)
    );
    CREATE TABLE delivery_capacity_windows(
      id serial PRIMARY KEY, pool_id integer NOT NULL REFERENCES delivery_resource_pools(id),
      starts_at timestamptz(3) NOT NULL, ends_at timestamptz(3) NOT NULL, CHECK(starts_at < ends_at),
      capacity integer NOT NULL CHECK(capacity>0), evidence text NOT NULL,
      UNIQUE(pool_id,starts_at)
    );
    CREATE TABLE delivery_resource_requirements(
      capability_id integer NOT NULL REFERENCES provider_capabilities(id),
      pool_id integer NOT NULL REFERENCES delivery_resource_pools(id), PRIMARY KEY(capability_id,pool_id)
    );
    CREATE TABLE delivery_arrangements(
      id serial PRIMARY KEY, item_id integer NOT NULL REFERENCES delivery_items(id),
      revision integer NOT NULL CHECK(revision>1), UNIQUE(item_id,revision),
      reservation_id integer NOT NULL REFERENCES delivery_arrangements(id),
      phase text NOT NULL CHECK(phase IN ('reserved','confirmed','in-progress','released','paused')),
      starts_at timestamptz(3) NOT NULL, ends_at timestamptz(3) NOT NULL, CHECK(starts_at<ends_at),
      expires_at timestamptz(3) NOT NULL, recorded_at timestamptz(3) NOT NULL,
      capability_id integer NOT NULL REFERENCES provider_capabilities(id), details jsonb NOT NULL,
      UNIQUE(id,item_id), FOREIGN KEY(reservation_id,item_id) REFERENCES delivery_arrangements(id,item_id)
    );
    CREATE INDEX delivery_arrangements_history ON delivery_arrangements(reservation_id,revision DESC);
    CREATE TABLE delivery_resource_slots(
      reservation_id integer NOT NULL REFERENCES delivery_arrangements(id),
      window_id integer NOT NULL REFERENCES delivery_capacity_windows(id), PRIMARY KEY(window_id,reservation_id)
    );
    CREATE TABLE delivery_resource_events(
      id serial PRIMARY KEY, staff_id integer NOT NULL REFERENCES staff(id),
      operation_key uuid NOT NULL, UNIQUE(staff_id,operation_key),
      action text NOT NULL CHECK(action IN ('capacity','reserve','confirm','start','release')),
      item_id integer REFERENCES delivery_items(id), arrangement_id integer UNIQUE,
      FOREIGN KEY(arrangement_id,item_id) REFERENCES delivery_arrangements(id,item_id),
      window_id integer UNIQUE REFERENCES delivery_capacity_windows(id),
      CHECK((action='capacity' AND window_id IS NOT NULL AND arrangement_id IS NULL AND item_id IS NULL)
        OR (action<>'capacity' AND window_id IS NULL AND arrangement_id IS NOT NULL AND item_id IS NOT NULL)),
      digest text NOT NULL, result text NOT NULL, signature text NOT NULL, recorded_at timestamptz NOT NULL DEFAULT clock_timestamp()
    );
    -- The original slot survives cancellation. A later event only shortens its effective interval.
    CREATE VIEW delivery_resource_usage AS
      SELECT w.pool_id,a.item_id,a.reservation_id,a.starts_at,a.phase,a.expires_at,
        CASE WHEN a.phase='released' THEN a.starts_at
          WHEN a.phase='paused' THEN greatest(a.starts_at,least(a.ends_at,a.recorded_at))
          ELSE a.ends_at END ends_at
      FROM delivery_resource_slots s JOIN delivery_capacity_windows w ON w.id=s.window_id
      JOIN LATERAL (SELECT * FROM delivery_arrangements WHERE reservation_id=s.reservation_id
        ORDER BY revision DESC LIMIT 1) a ON true;
    ${tables
      .map(
        (table) => `CREATE TRIGGER delivery_write BEFORE INSERT OR UPDATE OR DELETE ON ${table}
      FOR EACH ROW EXECUTE FUNCTION delivery_storage_guard();
      CREATE TRIGGER delivery_truncate BEFORE TRUNCATE ON ${table}
      FOR EACH STATEMENT EXECUTE FUNCTION delivery_storage_guard();`,
      )
      .join("\n")}
  `);
}

export async function down({ db }: MigrateDownArgs) {
  await db.execute(`LOCK TABLE ${tables.join(",")} IN ACCESS EXCLUSIVE MODE;
    DO $$ BEGIN IF ${tables.map((t) => `EXISTS(SELECT 1 FROM ${t})`).join(" OR ")} THEN
      RAISE EXCEPTION 'Preserve delivery history' USING ERRCODE='23514'; END IF; END $$;
    DROP VIEW delivery_resource_usage;
    DROP TABLE ${tables.toReversed().join(",")};`);
}
