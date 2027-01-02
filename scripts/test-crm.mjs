import { readFileSync, realpathSync } from "node:fs";
import { randomBytes, randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import pg from "pg";
import { financeModes } from "./lib/finance-target.mjs";
import { assertCrmTarget } from "./lib/crm-test-target.mjs";
import { crmCancellation, runCRMChild } from "./lib/crm-run-child.mjs";

if (process.version !== "v24.22.1") throw Error("Node24.22.1 required");
const mode = process.argv[2] ?? "test";
const quoteSnapshot = mode.startsWith("quote-snapshot-");
const deliveryModes = [
  "delivery-storage",
  "delivery-pending",
  "delivery-itemize",
  "delivery-resources",
  "delivery-execution",
  "delivery-decisions",
  "delivery-amendments",
  "delivery-amendment-confirm",
  "delivery-http",
  "delivery-acceptance",
];
const financeSuite = financeModes.includes(mode);
const deliverySuite = deliveryModes.includes(mode) || financeSuite;
if (
  ![
    "test",
    "types",
    "finance",
    ...financeModes,
    "delivery",
    ...deliveryModes,
    "quote-snapshot",
    "quote-snapshot-storage",
    "quote-snapshot-private",
    "quote-snapshot-private-upgrade",
    "quote-snapshot-evidence",
    "quote-snapshot-core",
    "quote-snapshot-options",
    "quote-snapshot-commands",
    "quote-snapshot-review",
    "quote-snapshot-lifecycle",
    "quote-snapshot-projection",
    "quote-snapshot-confirm-foundation",
    "quote-snapshot-confirm",
    "quote-snapshot-http",
    "quote-snapshot-acceptance",
    "provider-capabilities",
    "capability-commands",
    "catalog-version-storage",
    "catalog-version-commands",
    "catalog-version-read",
    "catalog-version-options",
    "catalog-version-retire",
    "catalog-version-http",
    "customer-access-restore",
    "customer-access-upgrade",
    "customer-access-acceptance",
    "trial-readiness",
    "customer-access-schema",
    "staff-session-race",
    "customer-access-core",
    "customer-access-preview",
    "customer-access-cutover-foundation",
    "customer-access-cutover",
    "customer-access-business",
    "customer-access-confirm",
    "customer-access-notices",
    "customer-access-dispatch",
    "customer-access-projections",
    "customer-access-crm",
    "customer-access-api",
    "customer-access-http",
    "build",
    "links",
    "session",
    "http",
    "preview",
    "overview",
    "assignments",
    "support-handoff",
    "modules",
    "followups",
    "status",
    "followup-migration",
    "followup-compat",
    "followup-workflow",
    "followup-history",
    "mail-dispatch",
    "followup-overview",
  ].includes(mode)
)
  throw Error("Unknown CRM test mode");
if (mode === "finance") {
  // Allow the owner to stop its worker and verify cleanup before escalating.
  const options = { stdio: "inherit", timeout: 1500000, killGrace: 60000 };
  await runCRMChild(["tests/integration/finance-cancel.mjs"], options);
  const completed = [];
  for (const child of financeModes) {
    await runCRMChild(["scripts/test-crm.mjs", child], options);
    completed.push(child);
  }
  console.log("Finance modes completed:", completed.join(", "));
  process.exit(0);
}
if (mode === "delivery") {
  for (const child of deliveryModes)
    execFileSync(process.execPath, ["scripts/test-crm.mjs", child], {
      stdio: "inherit",
      timeout: 600000,
    });
  process.exit(0);
}
if (mode === "quote-snapshot") {
  for (const child of [
    "quote-snapshot-storage",
    "quote-snapshot-private",
    "quote-snapshot-evidence",
    "quote-snapshot-core",
    "quote-snapshot-options",
    "quote-snapshot-commands",
    "quote-snapshot-review",
    "quote-snapshot-lifecycle",
    "quote-snapshot-projection",
    "quote-snapshot-confirm-foundation",
    "quote-snapshot-confirm",
    "quote-snapshot-http",
    "quote-snapshot-acceptance",
  ])
    execFileSync(process.execPath, ["scripts/test-crm.mjs", child], {
      stdio: "inherit",
      timeout: 600000,
    });
  process.exit(0);
}
if (mode === "quote-snapshot-private")
  execFileSync(process.execPath, ["scripts/test-crm.mjs", "quote-snapshot-private-upgrade"], {
    stdio: "inherit",
    timeout: 600000,
  });
const privateMode =
  deliverySuite ||
  quoteSnapshot ||
  ["customer-access-acceptance", "trial-readiness"].includes(mode);
if (mode === "quote-snapshot-evidence" && process.argv[3] !== "--source-upgrade")
  execFileSync(process.execPath, ["scripts/test-crm.mjs", mode, "--source-upgrade"], {
    stdio: "inherit",
    timeout: 600000,
  });
if (mode === "modules")
  execFileSync(process.execPath, ["scripts/test-crm.mjs", "provider-capabilities"], {
    stdio: "inherit",
    timeout: 600000,
  });
if (mode === "modules")
  execFileSync(process.execPath, ["scripts/test-crm.mjs", "capability-commands"], {
    stdio: "inherit",
    timeout: 600000,
  });
if (mode === "modules")
  execFileSync(process.execPath, ["scripts/test-crm.mjs", "catalog-version-storage"], {
    stdio: "inherit",
    timeout: 600000,
  });
if (mode === "modules")
  execFileSync(process.execPath, ["scripts/test-crm.mjs", "catalog-version-commands"], {
    stdio: "inherit",
    timeout: 600000,
  });
if (mode === "modules")
  execFileSync(process.execPath, ["scripts/test-crm.mjs", "catalog-version-read"], {
    stdio: "inherit",
    timeout: 600000,
  });
if (mode === "modules")
  execFileSync(process.execPath, ["scripts/test-crm.mjs", "catalog-version-options"], {
    stdio: "inherit",
    timeout: 600000,
  });
if (mode === "modules")
  execFileSync(process.execPath, ["scripts/test-crm.mjs", "catalog-version-retire"], {
    stdio: "inherit",
    timeout: 600000,
  });
if (mode === "modules")
  execFileSync(process.execPath, ["scripts/test-crm.mjs", "catalog-version-http"], {
    stdio: "inherit",
    timeout: 600000,
  });
if (mode === "test") {
  for (const childMode of [
    "staff-session-race",
    "customer-access-core",
    "customer-access-preview",
    "customer-access-cutover-foundation",
    "customer-access-cutover",
    "customer-access-business",
    "customer-access-confirm",
    "customer-access-notices",
    "customer-access-dispatch",
    "customer-access-projections",
    "customer-access-crm",
    "customer-access-api",
    "customer-access-restore",
    "customer-access-upgrade",
    "customer-access-acceptance",
    "trial-readiness",
    "customer-access-schema",
    "followup-migration",
    "followup-compat",
    "followup-workflow",
    "followup-history",
    "mail-dispatch",
    "followup-overview",
  ]) {
    if (childMode === "trial-readiness") {
      await runCRMChild(["scripts/test-crm.mjs", childMode], { stdio: "inherit" });
      await runCRMChild(["--import", "tsx", "tests/integration/trial-readiness-cancel.ts"], {
        stdio: "inherit",
      });
    } else
      execFileSync(process.execPath, ["scripts/test-crm.mjs", childMode], {
        stdio: "inherit",
        timeout: 600000,
      });
  }
}
const cancellation = mode === "trial-readiness" || financeSuite ? crmCancellation() : undefined;
const ci = process.env.GITHUB_ACTIONS === "true";
const name = "hua_crm_test_" + randomUUID().replaceAll("-", "");
const target = new URL("postgresql://crm_owner@127.0.0.1:55443/" + name);
target.password = ci ? "crm-ci-only" : readFileSync(".local/crm/pg-password", "utf8").trim();
assertCrmTarget(target.toString());
const maintenance = new URL(target);
maintenance.pathname = "/postgres";
const admin = new pg.Client({ connectionString: maintenance.toString() });
let created = false;
const financeDatabases = new Map();
const restoreName = "hua_crm_test_" + randomUUID().replaceAll("-", "");
let before;
const financeRun = financeSuite ? randomBytes(16).toString("hex") : "";
const migrationRole = [
  "finance-operating-storage",
  "finance-operating-access",
  "finance-operating-time",
  "finance-operating-cost",
].includes(mode)
  ? "hua_op_" + financeRun
  : null;
let migrationRoleOID;
async function inventory() {
  return (
    await admin.query(
      `SELECT d.oid,d.datname,
      coalesce(shobj_description(d.oid,'pg_database')='hua-crm-restore:'||$1::text,false) AS tagged,
      coalesce(('hua.finance_owner='||$1::text)=ANY(s.setconfig),false) AS owned
       FROM pg_database d LEFT JOIN pg_db_role_setting s ON s.setdatabase=d.oid AND s.setrole=0`,
      [financeRun],
    )
  ).rows;
}
let acceptanceRoot;
async function createFinanceDatabase(database) {
  await admin.query(`CREATE DATABASE "${database}"`);
  const oid = (await inventory()).find((r) => r.datname === database)?.oid;
  if (!oid || before.some((r) => r.oid === oid)) throw Error("Finance creation rejected");
  financeDatabases.set(database, oid);
  await admin.query(`COMMENT ON DATABASE "${database}" IS 'hua-crm-restore:${financeRun}'`);
}
async function cleanupFinance() {
  for (const [database, oid] of financeDatabases) {
    const current = (await inventory()).find((r) => r.datname === database);
    if (current?.oid !== oid || !current.tagged)
      throw Error("Refusing cleanup after finance ownership change");
    await admin.query(`DROP DATABASE "${database}" WITH (FORCE)`);
  }
  if (migrationRole && migrationRoleOID) {
    const { rows } = await admin.query(
      "SELECT oid FROM pg_roles WHERE rolname=$1 AND NOT rolcanlogin AND NOT rolsuper",
      [migrationRole],
    );
    if (rows[0]?.oid !== migrationRoleOID) throw Error("Operating migration role changed");
    await admin.query(`DROP ROLE "${migrationRole}"`);
    console.log("Operating migration role removed");
  }
  const after = await inventory();
  const remaining = after.filter(
    (r) =>
      r.owned ||
      r.tagged ||
      financeDatabases.has(r.datname) ||
      [...financeDatabases.values()].includes(r.oid),
  );
  if (
    remaining.length ||
    before.some((old) => !after.some((r) => r.oid === old.oid && r.datname === old.datname))
  )
    throw Error("Finance cleanup inventory mismatch");
  console.log("Finance run-owned databases remaining:", remaining.length);
}
try {
  await admin.connect();
  const identity = await admin.query(
    "SELECT current_user, current_setting('data_directory') AS directory, current_setting('server_version_num') AS version",
  );
  const row = identity.rows[0];
  if (
    row.current_user !== "crm_owner" ||
    Number(row.version) < 150000 ||
    Number(row.version) >= 160000 ||
    (ci
      ? row.directory !== "/var/lib/postgresql/data"
      : realpathSync(row.directory) !== realpathSync(".local/crm/pgdata"))
  )
    throw Error("Wrong CRM cluster identity");
  if (financeSuite) {
    before = await inventory();
    if (before.some((r) => [name, restoreName].includes(r.datname) || r.owned || r.tagged))
      throw Error("Finance run already exists");
    await createFinanceDatabase(name);
    await admin.query(`ALTER DATABASE "${name}" SET hua.finance_owner TO '${financeRun}'`);
    // A restore must preserve facts without inheriting the runner's write authority.
    await createFinanceDatabase(restoreName);
    if (migrationRole) {
      await admin.query(`CREATE ROLE "${migrationRole}" NOLOGIN NOINHERIT`);
      migrationRoleOID = (
        await admin.query("SELECT oid FROM pg_roles WHERE rolname=$1", [migrationRole])
      ).rows[0].oid;
    }
  } else {
    await admin.query(`CREATE DATABASE "${name}"`);
    created = true;
  }
  const restoreRunID =
    financeRun ||
    ([
      ...deliveryModes,
      "customer-access-restore",
      "customer-access-upgrade",
      "customer-access-acceptance",
      "quote-snapshot-storage",
      "quote-snapshot-private",
      "quote-snapshot-private-upgrade",
      "quote-snapshot-evidence",
      "quote-snapshot-core",
      "quote-snapshot-options",
      "quote-snapshot-commands",
      "quote-snapshot-review",
      "quote-snapshot-lifecycle",
      "quote-snapshot-projection",
      "quote-snapshot-confirm-foundation",
      "quote-snapshot-confirm",
      "quote-snapshot-http",
      "quote-snapshot-acceptance",
    ].includes(mode)
      ? randomBytes(16).toString("hex")
      : "");
  const catalogMaintenanceRunID =
    mode === "catalog-version-http" ? randomBytes(16).toString("hex") : "";
  if (restoreRunID && !financeSuite)
    await admin.query(`COMMENT ON DATABASE "${name}" IS 'hua-crm-restore:${restoreRunID}'`);
  if (deliverySuite)
    await admin.query(`ALTER DATABASE "${name}" SET hua.delivery_owner TO '${restoreRunID}'`);
  if (catalogMaintenanceRunID)
    await admin.query(
      `COMMENT ON DATABASE "${name}" IS 'hua-catalog-maintenance:${catalogMaintenanceRunID}'`,
    );
  const env = {
    PATH: process.env.PATH,
    HOME: process.env.HOME,
    TMPDIR: process.env.TMPDIR,
    DATABASE_URL: target.toString(),
    PAYLOAD_SECRET: randomBytes(48).toString("hex"),
    APP_ENV: "local",
    NODE_ENV: "production",
    APP_URL: "http://127.0.0.1:3201",
    HUA_DEMO_SCHEMA_PUSH: "false",
    DOTENV_CONFIG_PATH: "/dev/null",
    NEXT_TELEMETRY_DISABLED: "1",
    PAYLOAD_DISABLE_TELEMETRY: "true",
    WORKFLOW_MAIL_ENABLED: "false",
    BUSINESS_AI_ENABLED: "false",
    INTAKE_ENABLED: "false",
    HUA_CRM_ISOLATED: "true",
    HUA_CRM_ACCEPTANCE:
      deliverySuite || quoteSnapshot || mode === "customer-access-acceptance" ? "true" : "false",
    HUA_QUOTE_SNAPSHOT_ACCEPTANCE: deliverySuite || quoteSnapshot ? "true" : "false",
    ...(financeSuite
      ? {
          HUA_FINANCE_RESTORE_DB: restoreName,
          HUA_FINANCE_PURPOSE: mode,
          HUA_FINANCE_SOURCE: "ledger",
          HUA_FINANCE_STORAGE_RUN_ID: financeRun,
        }
      : {}),
    HUA_DELIVERY_STORAGE_RUN_ID: deliverySuite ? restoreRunID : "",
    HUA_QUOTE_SNAPSHOT_RUN_ID: deliverySuite || quoteSnapshot ? restoreRunID : "",
    HUA_CRM_RESTORE_RUN_ID: restoreRunID,
    HUA_CRM_RESTORE_SOURCE_DB: restoreRunID ? name : "",
    HUA_CATALOG_MAINTENANCE_ACCEPTANCE: catalogMaintenanceRunID ? "true" : "false",
    HUA_CATALOG_MAINTENANCE_RUN_ID: catalogMaintenanceRunID,
    HUA_CATALOG_MAINTENANCE_SOURCE_DB: catalogMaintenanceRunID ? name : "",
    CRM_CLUSTER_ROOT: row.directory,
    HUA_TRIAL_CANCEL_PROBE:
      mode === "trial-readiness" && process.argv[3] === "--cancel-probe" ? process.argv[4] : "",
  };
  const cwd = privateMode
    ? (acceptanceRoot = (
        await import("../tests/helpers/customer-acceptance-project.mjs")
      ).acceptanceProject())
    : resolve(".");
  const run = (args, overrides = {}) =>
    execFileSync(
      process.execPath,
      [
        ...(privateMode
          ? ["--import", resolve(cwd, "tests/helpers/customer-acceptance-transport.mjs")]
          : []),
        ...args,
      ],
      {
        env: { ...env, ...overrides },
        cwd,
        stdio: "inherit",
        timeout: mode === "preview" ? 3600000 : 600000,
      },
    );
  const controlled = (args, overrides = {}) =>
    runCRMChild(
      ["--import", resolve(cwd, "tests/helpers/customer-acceptance-transport.mjs"), ...args],
      { cwd, env: { ...env, ...overrides }, stdio: "inherit", signal: cancellation.signal },
    );
  if (financeSuite)
    await controlled([
      "--input-type=module",
      "-e",
      "await (await import('./tests/helpers/finance-preflight.mjs')).financePreflight()",
    ]);
  if (mode === "finance-storage" && process.argv[3] === "--cancel-probe") {
    // Never signal an unprotected owner, even if the cancellation handler regresses.
    if (!process.send || !process.listenerCount("SIGTERM"))
      throw Error("Unprotected finance owner");
    process.send({ project: cwd });
    await controlled(["-e", "setTimeout(() => process.exit(2), 15000)"]);
    throw Error("Finance cancellation probe did not interrupt the worker");
  }
  if (mode === "types") {
    run(["node_modules/payload/bin.js", "generate:types"]);
    run(["node_modules/payload/bin.js", "generate:importmap"]);
  } else {
    if (mode === "trial-readiness" || financeSuite)
      await controlled(["node_modules/payload/bin.js", "migrate"], { APP_ENV: "migration-test" });
    else if (mode !== "customer-access-upgrade")
      run(["node_modules/payload/bin.js", "migrate"], { APP_ENV: "migration-test" });
    if (mode === "test" || mode === "customer-access-http") {
      run(["--import", "tsx", "tests/integration/customer-access-ui-render.tsx"]);
      run(["--import", "tsx", "tests/integration/customer-cutover-ui-render.tsx"]);
      run(["--import", "tsx", "tests/integration/customer-access-recovery-render.tsx"]);
      run(["--import", "tsx", "tests/integration/customer-independent-grant-render.tsx"]);
      run(["--import", "tsx", "tests/integration/customer-revoke-render.tsx"]);
      run(["--import", "tsx", "tests/integration/customer-imported-revoke-render.tsx"]);
      run(["--import", "tsx", "tests/integration/customer-crm-grant-render.tsx"]);
      run(["--import", "tsx", "tests/integration/customer-inquiry-entry-render.tsx"]);
    }
    if (mode === "followup-overview")
      run(["--import", "tsx", "tests/integration/crm-followup-ui-render.tsx"]);
    if (financeSuite) await controlled(["--import", "tsx", `tests/integration/${mode}.ts`]);
    else if (deliverySuite) run(["--import", "tsx", `tests/integration/${mode}.ts`]);
    else if (quoteSnapshot) {
      if (mode === "quote-snapshot-acceptance")
        run(["--import", "tsx", "tests/integration/quote-snapshot-acceptance.ts"]);
      if (mode === "quote-snapshot-lifecycle")
        run(["--import", "tsx", "tests/integration/quote-snapshot-lifecycle.ts"]);
      if (mode === "quote-snapshot-http") {
        run(["--import", "tsx", "tests/integration/quote-v3-staff-render.tsx"]);
        run(["--import", "tsx", "tests/integration/quote-v3-customer-render.tsx"]);
        run(["--import", "tsx", "tests/integration/quote-snapshot-http.ts"]);
      }
      if (mode === "quote-snapshot-confirm")
        run(["--import", "tsx", "tests/integration/quote-snapshot-confirm.ts"]);
      if (mode === "quote-snapshot-confirm-foundation")
        run(["--import", "tsx", "tests/integration/quote-snapshot-confirm-foundation.ts"]);
      if (mode === "quote-snapshot-projection")
        run(["--import", "tsx", "tests/integration/quote-snapshot-projection.ts"]);
      if (mode === "quote-snapshot-review")
        run(["--import", "tsx", "tests/integration/quote-snapshot-review.ts"]);
      if (mode === "quote-snapshot-commands")
        run(["--import", "tsx", "tests/integration/quote-snapshot-commands.ts"]);
      if (mode === "quote-snapshot-options")
        run(["--import", "tsx", "tests/integration/quote-snapshot-options.ts"]);
      if (mode === "quote-snapshot-core")
        run(["--import", "tsx", "tests/integration/quote-snapshot-core.ts"]);
      if (mode === "quote-snapshot-evidence")
        run([
          "--import",
          "tsx",
          `tests/integration/quote-snapshot-evidence${process.argv[3] === "--source-upgrade" ? "-upgrade" : ""}.ts`,
        ]);
      if (mode === "quote-snapshot-storage" || mode === "quote-snapshot-private-upgrade")
        run(["--import", "tsx", "tests/integration/quote-snapshot-storage.ts"]);
      if (mode === "quote-snapshot-private") {
        for (const phase of ["seed", "verify"])
          run(["--import", "tsx", "tests/integration/quote-snapshot-boot.ts", phase]);
        run(["--import", "tsx", "tests/integration/quote-snapshot-private.ts"]);
      }
      if (mode === "quote-snapshot-private-upgrade")
        run(["--import", "tsx", "tests/integration/quote-snapshot-private-upgrade.ts"]);
    } else if (mode === "catalog-version-retire")
      run(["--import", "tsx", "tests/integration/catalog-version-retire.ts"]);
    else if (mode === "catalog-version-http") {
      run(["--import", "tsx", "tests/catalog-pricing-ui-render.tsx"]);
      run(["node_modules/next/dist/bin/next", "build", "--webpack"]);
      run(["--import", "tsx", "tests/integration/catalog-pricing-http.ts"]);
    } else if (mode === "catalog-version-read")
      run(["--import", "tsx", "tests/integration/catalog-version-read.ts"]);
    else if (mode === "catalog-version-options")
      run(["--import", "tsx", "tests/integration/catalog-version-options.ts"]);
    else if (mode === "catalog-version-commands")
      run(["--import", "tsx", "tests/integration/catalog-version-commands.ts"]);
    else if (mode === "catalog-version-storage")
      run(["--import", "tsx", "tests/integration/catalog-version-storage.ts"]);
    else if (mode === "capability-commands")
      run(["--import", "tsx", "tests/integration/capability-commands.ts"]);
    else if (mode === "provider-capabilities")
      run(["--import", "tsx", "tests/integration/provider-capabilities.ts"]);
    else if (mode === "build") run(["node_modules/next/dist/bin/next", "build", "--webpack"]);
    else if (mode === "customer-access-http") {
      run(["node_modules/next/dist/bin/next", "build", "--webpack"]);
      run(["--import", "tsx", "tests/integration/crm-http.ts"]);
    } else if (mode === "customer-access-acceptance")
      run(["--import", "tsx", "tests/integration/customer-access-acceptance.ts"]);
    else if (mode === "trial-readiness")
      await controlled(["--import", "tsx", "tests/integration/trial-readiness.ts"]);
    else if (mode === "http" || mode === "preview")
      run([
        "--import",
        "tsx",
        "tests/integration/crm-http.ts",
        ...(mode === "preview" ? ["--preview"] : []),
      ]);
    else if (mode === "customer-access-upgrade")
      run(["--import", "tsx", "tests/integration/customer-access-upgrade.ts"]);
    else if (mode === "customer-access-restore")
      run(["--import", "tsx", "tests/integration/customer-access-restore.ts"]);
    else if (mode === "followup-overview")
      run(["--import", "tsx", "tests/integration/crm-followup-overview.ts"]);
    else if (mode === "staff-session-race")
      run(["--import", "tsx", "tests/integration/staff-session-race.ts"]);
    else if (mode === "customer-access-core")
      run(["--import", "tsx", "tests/integration/customer-access-core.ts"]);
    else if (mode === "customer-access-preview")
      run(["--import", "tsx", "tests/integration/customer-access-preview.ts"]);
    else if (mode === "customer-access-cutover-foundation")
      run(["--import", "tsx", "tests/integration/customer-access-cutover-foundation.ts"]);
    else if (mode === "customer-access-api")
      run(["--import", "tsx", "tests/integration/customer-access-api.ts"]);
    else if (mode === "customer-access-crm")
      run(["--import", "tsx", "tests/integration/customer-access-crm.ts"]);
    else if (mode === "customer-access-projections")
      run(["--import", "tsx", "tests/integration/customer-access-projections.ts"]);
    else if (mode === "customer-access-dispatch")
      run(["--import", "tsx", "tests/integration/customer-access-dispatch.ts"]);
    else if (mode === "customer-access-notices")
      run(["--import", "tsx", "tests/integration/customer-access-notices.ts"]);
    else if (mode === "customer-access-confirm")
      run(["--import", "tsx", "tests/integration/customer-access-confirm.ts"]);
    else if (mode === "customer-access-business")
      run(["--import", "tsx", "tests/integration/customer-access-business.ts"]);
    else if (mode === "customer-access-cutover")
      run(["--import", "tsx", "tests/integration/customer-access-cutover.ts"]);
    else if (mode === "customer-access-schema")
      run(["--import", "tsx", "tests/integration/customer-access-schema.ts"]);
    else if (mode === "followups") run(["--import", "tsx", "tests/integration/crm-followups.ts"]);
    else if (mode === "followup-migration")
      run(["--import", "tsx", "tests/integration/crm-followup-migration.ts"]);
    else if (mode === "followup-compat")
      run(["--import", "tsx", "tests/integration/crm-followup-compat.ts"]);
    else if (mode === "followup-workflow")
      run(["--import", "tsx", "tests/integration/crm-followup-workflow.ts"]);
    else if (mode === "followup-history") {
      run(["--import", "tsx", "tests/helpers/isolated-module-bootstrap.ts"]);
      for (const suite of ["intake-followups", "staff-monthly-performance", "staff-today"])
        run(["--import", "tsx", `tests/integration/${suite}.ts`]);
    } else if (mode === "mail-dispatch") {
      run(["--import", "tsx", "tests/helpers/isolated-module-bootstrap.ts"]);
      run(["--import", "tsx", "tests/integration/crm-mail-dispatch.ts"]);
    } else if (mode === "support-handoff") {
      run(["--import", "tsx", "tests/helpers/isolated-module-bootstrap.ts"]);
      run(["--import", "tsx", "tests/integration/support-agent.ts"]);
    } else if (mode === "status") {
      run(["--import", "tsx", "tests/helpers/isolated-module-bootstrap.ts"]);
      run(["--import", "tsx", "tests/integration/inquiry-status.ts"]);
    } else if (mode === "session") run(["--import", "tsx", "tests/integration/crm-session.ts"]);
    else if (mode === "assignments")
      run(["--import", "tsx", "tests/integration/crm-assignments.ts"]);
    else if (mode === "overview") run(["--import", "tsx", "tests/integration/crm-overview.ts"]);
    else if (mode === "links") run(["--import", "tsx", "tests/integration/crm-links.ts"]);
    else if (mode === "modules") {
      run(["--import", "tsx", "tests/helpers/isolated-module-bootstrap.ts"]);
      for (const suite of [
        "permissions-content",
        "catalog",
        "institutions",
        "lifestyle",
        "housekeeping",
        "content-agent",
        "support-agent",
        "support-voice",
        "calls",
        "support-operations",
        "support-operations-db",
        "intake-case",
        "trial-defaults",
        "workflow-customer",
      ])
        run(["--import", "tsx", `tests/integration/${suite}.ts`]);
    } else {
      run(["--import", "tsx", "tests/integration/crm.ts"]);
      run(["--import", "tsx", "tests/integration/crm-links.ts"]);
      run(["--import", "tsx", "tests/integration/crm-session.ts"]);
      run(["--import", "tsx", "tests/integration/crm-overview.ts"]);
      run(["--import", "tsx", "tests/integration/crm-assignments.ts"]);
      run(["--import", "tsx", "tests/integration/crm-followups.ts"]);
      for (const suite of ["inquiry-status", "business", "customer", "permissions-business"])
        run(["--import", "tsx", `tests/integration/${suite}.ts`]);
      run(["node_modules/next/dist/bin/next", "build", "--webpack"]);
      run(["--import", "tsx", "tests/integration/crm-http.ts"]);
    }
  }
} finally {
  try {
    if (financeSuite && before) await cleanupFinance();
    else if (created) await admin.query(`DROP DATABASE "${name}" WITH (FORCE)`);
  } finally {
    try {
      await admin.end();
    } finally {
      cancellation?.dispose();
      if (acceptanceRoot)
        (await import("../tests/helpers/customer-acceptance-project.mjs")).cleanupAcceptanceProject(
          acceptanceRoot,
        );
    }
  }
}
console.log(`CRM ${mode} completed; only run-owned database removed.`);
