import { writeFileSync, renameSync } from "node:fs";

export function publishTrialCheckpoint(path: string, state: Record<string, unknown>) {
  const pending = path + ".pending";
  writeFileSync(pending, JSON.stringify(state), { mode: 0o600, flag: "wx" });
  renameSync(pending, path);
}
