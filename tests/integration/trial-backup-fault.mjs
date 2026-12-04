import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdir, writeFile, readFile, access } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { verifyFaultRunnerInterrupt } from "../helpers/trial-backup-fault-interrupt.mjs";
import {
  faultCluster,
  freeFaultPort,
  untilFault as pollFault,
  faultInterruption,
  stopFaultChild,
  faultChildExit,
} from "../helpers/trial-backup-fault-resources.mjs";

const root = fileURLToPath(new URL("../..", import.meta.url));
const helper = path.join(root, "tests/helpers/trial-backup-fault-process.mjs");
const interruption = faultInterruption();
const untilFault = (test, ms) =>
  pollFault(() => {
    interruption.signal.throwIfAborted();
    return test();
  }, ms);
const probe = process.argv[2] === "--interrupt-probe";
const exists = (file) =>
  access(file).then(
    () => true,
    () => false,
  );
const quote = (text) => "'" + text.replaceAll("'", "'\\''") + "'";
const cluster = await faultCluster(root);
const lastSuccess = "2000-01-01T00:00:00.000Z";
let child;
let stage = "initial";
let currentWork;
let currentLog = "";
try {
  stage = "ownership refusal";
  const ownerFile = path.join(cluster.work, "owner.json");
  const originalOwner = await readFile(ownerFile);
  try {
    await writeFile(ownerFile, JSON.stringify({ ...JSON.parse(originalOwner), runID: "unowned" }), {
      mode: 0o600,
    });
    await assert.rejects(cluster.stop());
  } finally {
    await writeFile(ownerFile, originalOwner, { mode: 0o600 });
  }
  const alive = await cluster.client();
  try {
    assert.equal((await alive.query("SELECT 1 AS n")).rows[0].n, 1);
  } finally {
    await alive.end();
  }
  console.log("PASS mismatched ownership refuses cluster stop");
  const pidFile = path.join(cluster.pgdata, "postmaster.pid");
  const originalPID = await readFile(pidFile);
  try {
    const changed = originalPID.toString().split("\n");
    changed[2] = String(Number(changed[2]) + 1);
    await writeFile(pidFile, changed.join("\n"));
    await assert.rejects(cluster.stop());
  } finally {
    await writeFile(pidFile, originalPID);
  }
  console.log("PASS substituted postmaster identity refuses signal");
  for (const scenario of probe
    ? ["publish"]
    : [
        "startup-write",
        "capture",
        "capture-delayed",
        "capture-cleanup-failure",
        "publish",
        "parent-disconnect",
        "lock-cleanup-failure",
        "bundle-cleanup-failure",
        "hung",
        "resume-failure",
        "close-failure",
        "db-close-failure",
      ]) {
    stage = scenario + " prepare";
    const work = path.join(cluster.work, scenario);
    currentWork = work;
    currentLog = "";
    await mkdir(path.join(work, ".local/content-media/.backup-ops"), {
      recursive: true,
      mode: 0o700,
    });
    const database = "fault_" + randomBytes(12).toString("hex");
    const admin = await cluster.client();
    try {
      await admin.query('CREATE DATABASE "' + database + '"');
    } finally {
      await admin.end();
    }
    const db = await cluster.client(database);
    try {
      await db.query(
        "CREATE TABLE content_media(filename text); CREATE TABLE fault_identity(run_id text); CREATE TABLE facts(id int, value text)",
      );
      await db.query("INSERT INTO fault_identity VALUES($1)", [cluster.runID]);
      await db.query("INSERT INTO facts VALUES(1,'synthetic untouched')");
    } finally {
      await db.end();
    }
    const port = await freeFaultPort();
    let internalPort = await freeFaultPort();
    while (port === internalPort) internalPort = await freeFaultPort();
    const databaseURL = cluster.url(database);
    await writeFile(
      path.join(work, "case.json"),
      JSON.stringify({
        runID: cluster.runID,
        scenario,
        internalPort,
        databaseURL,
        pgdata: cluster.pgdata,
        systemID: cluster.systemID,
      }),
      { flag: "wx", mode: 0o600 },
    );
    const stateFile = path.join(work, ".local/content-media/.backup-ops/state.json");
    await writeFile(
      stateFile,
      JSON.stringify({ phase: "serving", inProgress: false, lastSuccess }),
      { mode: 0o600 },
    );
    let toolPath = cluster.bin;
    if (scenario.startsWith("capture")) {
      toolPath = path.join(work, "bin");
      await mkdir(toolPath, { mode: 0o700 });
      await writeFile(
        path.join(toolPath, "pg_dump"),
        '#!/bin/sh\nif [ "$1" = "--version" ]; then exec ' +
          quote(path.join(cluster.bin, "pg_dump")) +
          ' "$@"; fi\nexec ' +
          [process.execPath, helper, "dump", work, cluster.runID].map(quote).join(" ") +
          "\n",
        { mode: 0o700 },
      );
    }
    const env = {
      PATH: toolPath + path.delimiter + cluster.bin + path.delimiter + process.env.PATH,
      APP_ENV: "trial",
      NODE_ENV: "production",
      APP_URL: "https://fixture.invalid",
      PORT: String(port),
      DATABASE_URL: databaseURL,
      PAYLOAD_SECRET: randomBytes(32).toString("hex"),
      SITE_LOCALES: "en,zh",
      SEARCH_ENGINE_INDEXING: "false",
      INTAKE_ENABLED: "false",
      TRIAL_ACCESS_REQUIRED: "true",
      TRIAL_ACCESS_USER: "fixture",
      TRIAL_ACCESS_PASSWORD: randomBytes(32).toString("hex"),
      TRIAL_WORKERS_ENABLED: "false",
      WORKFLOW_MAIL_ENABLED: "false",
      BUSINESS_AI_ENABLED: "false",
      SUPPORT_CALL_AI_ENABLED: "false",
      VISA_CHECKER_ENABLED: "false",
      TRIAL_BACKUP_ENABLED: "true",
      TRIAL_BACKUP_SOURCE_SHA: "a".repeat(40),
      RENDER_GIT_COMMIT: "a".repeat(40),
      TRIAL_BACKUP_R2_ENDPOINT: "https://" + "b".repeat(32) + ".r2.cloudflarestorage.com",
      TRIAL_BACKUP_R2_ACCESS_KEY_ID: "fictional",
      TRIAL_BACKUP_R2_SECRET_ACCESS_KEY: "fictional",
      TRIAL_BACKUP_BUCKET: "huacompanion-trial-backups",
      TRIAL_BACKUP_RUN_ON_START: "false",
      TRIAL_BACKUP_SCHEDULE_ENABLED: scenario === "startup-write" ? "true" : "false",
    };
    child = spawn(process.execPath, [helper, "runtime", work, cluster.runID], {
      cwd: work,
      env,
      stdio: ["ignore", "pipe", "pipe", "ipc"],
    });
    const exited = faultChildExit(child);
    let ready = false;
    let observed;
    let text = "";
    child.stdout.on("data", (b) => {
      text += b;
      currentLog += b;
    });
    child.stderr.on("data", (b) => {
      text += b;
      currentLog += b;
    });
    child.on("message", (m) => {
      if (m.event === "ready") ready = true;
      if (m.event === "observed") observed = m;
    });
    stage = scenario + " startup";
    if (scenario === "startup-write") {
      await untilFault(() => exists(path.join(work, "startup-write-ready")));
      child.kill("SIGTERM");
      await untilFault(() => text.includes("backup_shutdown"), 13000);
      assert.ok(text.includes("backup_shutdown_pending"), "startup write must stay pending");
      assert.equal(await exists(path.join(work, "store-closed")), false);
      await writeFile(path.join(work, "release-startup"), "release", { mode: 0o600 });
    } else {
      await untilFault(() => {
        if (child.exitCode !== null) throw Error("Native fixture startup failed");
        return ready;
      });
      child.send({ runID: cluster.runID, command: "run" });
      stage = scenario + " gate";
      if (!["resume-failure", "db-close-failure"].includes(scenario)) {
        await untilFault(() =>
          exists(
            path.join(work, scenario.startsWith("capture") ? "capture-ready" : "publish-ready"),
          ),
        );
        if (probe) {
          assert.ok(process.connected);
          process.send({
            event: "fault-probe",
            work: cluster.work,
            port,
            internalPort,
            pgPort: cluster.port,
          });
          await untilFault(() => false, 60000);
        }
        if (scenario === "parent-disconnect") child.disconnect();
        else child.kill("SIGTERM");
      }
      if (scenario === "capture-delayed") {
        await untilFault(() => exists(path.join(work, "capture-term")));
        assert.equal(text.includes('"event":"backup_shutdown"'), false);
        assert.equal(await exists(path.join(work, "store-closed")), false);
        child.send({ runID: cluster.runID, command: "observe" });
        await untilFault(() => Boolean(observed));
        assert.equal(observed.status.stage, "waitRun");
        await writeFile(path.join(work, "release-capture"), "release", { mode: 0o600 });
      }
    }
    await untilFault(
      () => {
        if (child.exitCode !== null && !text.includes("backup_shutdown"))
          throw Error("Missing terminal shutdown receipt");
        return scenario === "startup-write"
          ? text.includes('"event":"backup_shutdown"')
          : text.includes("backup_shutdown");
      },
      scenario === "hung" ? 13000 : 10000,
    );
    if (scenario === "hung") {
      child.kill("SIGTERM");
      child.send({ runID: cluster.runID, command: "observe" });
      await untilFault(() => Boolean(observed));
      assert.equal(observed.same, true);
      assert.equal(observed.status.phase, "stopping");
      assert.equal(observed.status.stage, "waitRun");
      assert.equal(observed.status.timedOut, true);
      assert.equal(await exists(path.join(work, "store-closed")), false);
      assert.equal(JSON.parse(await readFile(stateFile, "utf8")).inProgress, true);
      assert.equal((await fetch(`http://127.0.0.1:${port}/admin`)).status, 503);
      assert.equal((await fetch(`http://127.0.0.1:${port}/api/health`)).status, 200);
      const held = await cluster.client(database);
      try {
        assert.equal(
          Number(
            (
              await held.query(
                "SELECT count(*) n FROM pg_locks WHERE locktype='advisory' AND objid=726290",
              )
            ).rows[0].n,
          ),
          1,
        );
      } finally {
        await held.end();
      }
      assert.equal(
        await exists(path.join(work, ".local/content-media/.backup-ops/run.lock")),
        true,
      );
      child.kill("SIGKILL"); // Only the ChildProcess created above, after incomplete evidence.
    }
    stage = scenario + " exit";
    let timer;
    const [code, signal] = await Promise.race([
      exited,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Error("Owned fixture exit expired")), 10000);
      }),
    ]).finally(() => clearTimeout(timer));
    if (scenario === "hung") assert.equal(signal, "SIGKILL");
    else {
      assert.equal(
        code,
        [
          "resume-failure",
          "parent-disconnect",
          "startup-write",
          "close-failure",
          "db-close-failure",
          "lock-cleanup-failure",
          "bundle-cleanup-failure",
          "capture-cleanup-failure",
        ].includes(scenario)
          ? 1
          : 0,
      );
      assert.ok(
        text.includes(
          [
            "close-failure",
            "db-close-failure",
            "lock-cleanup-failure",
            "bundle-cleanup-failure",
            "capture-cleanup-failure",
          ].includes(scenario)
            ? '"phase":"failed"'
            : '"phase":"closed"',
        ),
      );
      if (scenario === "close-failure") assert.ok(text.includes('"failedStages":["closeStore"]'));
      if (
        [
          "db-close-failure",
          "lock-cleanup-failure",
          "bundle-cleanup-failure",
          "capture-cleanup-failure",
        ].includes(scenario)
      )
        assert.ok(text.includes('"failedStages":["waitRun"]'));
      assert.equal(text.includes("fictional secret close failure"), false);
      assert.equal(await exists(path.join(work, "store-closed")), scenario !== "close-failure");
    }
    await writeFile(path.join(work, "process-log.txt"), text, { mode: 0o600 });
    child = undefined;
    await untilFault(async () => {
      try {
        await fetch(`http://127.0.0.1:${internalPort}/api/health`, {
          signal: AbortSignal.timeout(200),
        });
        return false;
      } catch {
        return true;
      }
    });
    const inspect = await cluster.client(database);
    try {
      assert.equal(
        Number(
          (
            await inspect.query(
              "SELECT count(*) n FROM pg_stat_activity WHERE datname=current_database() AND application_name='hua-trial-backup'",
            )
          ).rows[0].n,
        ),
        0,
      );
      assert.equal(
        Number(
          (
            await inspect.query(
              "SELECT count(*) n FROM pg_locks WHERE locktype='advisory' AND objid=726290",
            )
          ).rows[0].n,
        ),
        0,
      );
      assert.equal(
        (await inspect.query("SELECT value FROM facts")).rows[0].value,
        "synthetic untouched",
      );
    } finally {
      await inspect.end();
    }
    const persisted = JSON.parse(await readFile(stateFile, "utf8"));
    assert.equal(persisted.lastSuccess, lastSuccess);
    assert.equal(persisted.inProgress, scenario === "hung");
    assert.equal(await exists(path.join(work, "unexpected-index")), false);
    if (!["hung", "lock-cleanup-failure"].includes(scenario))
      assert.equal(
        await exists(path.join(work, ".local/content-media/.backup-ops/run.lock")),
        false,
      );
    console.log("PASS owned fault scenario " + scenario);
  }
  if (!probe) await verifyFaultRunnerInterrupt(root);
} catch (error) {
  if (currentWork)
    await writeFile(path.join(currentWork, "assertion-log.txt"), String(error.stack), {
      mode: 0o600,
    });
  throw Error("Controlled fault acceptance failed: " + stage);
} finally {
  try {
    await stopFaultChild(child);
    if (currentWork)
      await writeFile(path.join(currentWork, "process-log.txt"), currentLog, { mode: 0o600 });
  } finally {
    try {
      await cluster.stop();
    } finally {
      interruption.close();
    }
  }
}
