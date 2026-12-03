import assert from "node:assert/strict";
import type { SpawnSyncReturns } from "node:child_process";
import { mkdtemp, mkdir, readdir, realpath, symlink, rm } from "node:fs/promises";
import { resolve, join } from "node:path";
export function guardRefused(result: SpawnSyncReturns<string>, reason: RegExp) {
  assert.equal(
    result.error,
    undefined,
    "probe must start and finish without launch/timeout errors",
  );
  assert.equal(result.signal, null, "probe must not be killed by a signal");
  assert.equal(result.status, 1, "probe must report an ordinary rejected entry");
  assert.match(result.stderr, reason);
}
export async function redirectedParentRefused(
  probe: (env: Record<string, string>, args: string[], cwd: string) => SpawnSyncReturns<string>,
) {
  const root = await mkdtemp(resolve(".local/d4b-parent-probe-"));
  const cwd = join(root, "cwd"),
    foreign = join(root, "foreign");
  try {
    await mkdir(cwd, { mode: 0o700 });
    await mkdir(foreign, { mode: 0o700 });
    const cluster = await realpath(resolve(".local/crm")).catch(() => null);
    if (cluster) await symlink(cluster, join(foreign, "crm"));
    await symlink(foreign, join(cwd, ".local"));
    const before = await readdir(foreign);
    guardRefused(probe({}, ["--write-parent"], cwd), /Restore parent path rejected/);
    assert.deepEqual(await readdir(foreign), before, "redirected parent must receive no files");
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}
