import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, rmSync, mkdirSync, realpathSync, lstatSync } from "node:fs";
import { resolve, basename } from "node:path";
import pg from "pg";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { crmCancellation } from "../../scripts/lib/crm-run-child.mjs";

const nonce = randomBytes(16).toString("hex");
mkdirSync(".local/trial-readiness", { recursive: true, mode: 0o700 });
const report = resolve(`.local/trial-readiness/cancel-${nonce}.json`);
const child = spawn(
  process.execPath,
  ["scripts/test-crm.mjs", "trial-readiness", "--cancel-probe", nonce],
  { stdio: "inherit" },
);
const exited = once(child, "exit");
const cancellation = crmCancellation();
const relay = () => child.kill("SIGTERM");
cancellation.signal.addEventListener("abort", relay, { once: true });
const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const wait = async (f: () => boolean, milliseconds = 180000) => {
  const deadline = Date.now() + milliseconds;
  while (!f()) {
    cancellation.signal.throwIfAborted();
    assert.ok(Date.now() < deadline, "owned cancellation completion deadline");
    await new Promise((r) => setTimeout(r, 30));
  }
};
let state:
  | {
      chrome: number;
      profile: string;
      next: number;
      integration: number;
      database: string;
      project: string;
    }
  | undefined;
let admin: pg.Client | undefined;
let proof:
  { project: string; profile: string; projectInode: number; profileInode: number } | undefined;
try {
  await wait(() => existsSync(report) || child.exitCode !== null || child.signalCode !== null);
  assert.ok(existsSync(report), "owned child reaches actual Chrome-ready checkpoint");
  state = JSON.parse(readFileSync(report, "utf8"));
  assert.match(state!.database, /^hua_crm_test_[a-f0-9]{32}$/);
  assert.equal(realpathSync(state!.project), state!.project);
  assert.equal(resolve(state!.project, ".."), resolve(".local"));
  assert.match(basename(state!.project), /^d4c-app-/);
  assert.match(basename(state!.profile), /^hua-inquiry-entry-/);
  assert.equal(lstatSync(state!.project).uid, process.getuid?.());
  assert.equal(lstatSync(state!.profile).uid, process.getuid?.());
  proof = {
    project: state!.project,
    profile: state!.profile,
    projectInode: lstatSync(state!.project).ino,
    profileInode: lstatSync(state!.profile).ino,
  };
  const url = new URL(`postgresql://crm_owner@127.0.0.1:55443/${state!.database}`);
  url.password =
    process.env.GITHUB_ACTIONS === "true"
      ? "crm-ci-only"
      : readFileSync(".local/crm/pg-password", "utf8").trim();
  assertCrmTarget(url.toString());
  url.pathname = "/postgres";
  admin = new pg.Client({ connectionString: url.toString() });
  await admin.connect();
  const identity = (
    await admin.query(
      "SELECT current_user AS role,current_setting('data_directory') AS dir,current_setting('server_version_num')::int AS version",
    )
  ).rows[0];
  assert.equal(identity.role, "crm_owner");
  assert.ok(identity.version >= 150000 && identity.version < 160000);
  assert.equal(
    identity.dir,
    process.env.GITHUB_ACTIONS === "true"
      ? "/var/lib/postgresql/data"
      : realpathSync(".local/crm/pgdata"),
  );
  child.kill("SIGTERM");
  await exited;
  await wait(
    () => !alive(state!.next) && !alive(state!.chrome) && !alive(state!.integration),
    12000,
  );
  assert.equal(existsSync(state!.project), false, "owner removed its private project");
  assert.equal(existsSync(state!.profile), false, "Chrome profile removed");
  assert.equal(
    (await admin.query("SELECT 1 FROM pg_database WHERE datname=$1", [state!.database])).rowCount,
    0,
  );
  console.log(
    "PASS readiness actual SIGTERM at Chrome-ready cleans Next/Chrome/profile/private project/random DB",
  );
} finally {
  if (child.exitCode === null && child.signalCode === null) child.kill("SIGTERM");
  await Promise.race([
    exited,
    new Promise((r) => {
      const timer = setTimeout(r, 20000);
      timer.unref();
    }),
  ]);
  if (state && proof && admin) {
    for (const pid of [state.integration, state.next, state.chrome])
      if (alive(pid)) process.kill(pid, "SIGKILL");
    await admin.query(`DROP DATABASE IF EXISTS "${state.database}" WITH (FORCE)`);
    for (const [path, inode] of [
      [proof.project, proof.projectInode],
      [proof.profile, proof.profileInode],
    ] as const)
      if (
        existsSync(path) &&
        lstatSync(path).ino === inode &&
        lstatSync(path).uid === process.getuid?.()
      )
        rmSync(path, { recursive: true });
  }
  await admin?.end();
  cancellation.signal.removeEventListener("abort", relay);
  cancellation.dispose();
}
