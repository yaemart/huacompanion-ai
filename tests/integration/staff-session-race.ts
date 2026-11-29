import assert from "node:assert/strict";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { testStaffSessionRace } from "../helpers/staff-session-race";
import { guardNativeStaffSessions } from "../../src/cms/customer/staff-session-guard";
assertCrmTarget(process.env.DATABASE_URL ?? "");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
try {
  const hooks = p.collections.staff.config.hooks.beforeOperation;
  assert.ok(hooks.includes(guardNativeStaffSessions));
  for (const operation of ["login", "refresh"] as const) {
    p.collections.staff.config.hooks.beforeOperation = hooks.filter(
      (h) => h !== guardNativeStaffSessions,
    );
    try {
      await assert.rejects(
        () => testStaffSessionRace(p, [operation]),
        (error: unknown) =>
          error instanceof assert.AssertionError &&
          error.message.startsWith(
            `${operation} must never restore a session removed by completed native logout`,
          ),
      );
      console.log(`RED reproduced: native ${operation} restored logged-out session without guard`);
    } finally {
      p.collections.staff.config.hooks.beforeOperation = hooks;
    }
    await testStaffSessionRace(p, [operation]);
  }
  await (await import("../helpers/staff-session-review")).testStaffSessionReview(p);
} finally {
  await p.destroy();
}
process.exit(0);
