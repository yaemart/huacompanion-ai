import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
import { crmCancellation } from "../../scripts/lib/crm-run-child.mjs";
import { customerAccessReleased } from "../../src/server/customer/access-release";
import { acceptanceServer, acceptanceBase } from "../helpers/customer-acceptance-server";
import { databaseFingerprints } from "../helpers/database-fingerprints";
import { trialReadinessBrowser } from "../helpers/trial-readiness-browser";
import { publishTrialCheckpoint } from "../helpers/trial-checkpoint";

assertCrmTarget(process.env.DATABASE_URL!);
assert.equal(process.env.HUA_CRM_ACCEPTANCE, "false");
assert.equal(process.env.INTAKE_ENABLED, "false");
const { getPayload } = await import("payload");
const p = await getPayload({ config: (await import("../../src/payload.config")).default });
const cancellation = crmCancellation();
let server: Awaited<ReturnType<typeof acceptanceServer>> | undefined;
try {
  assert.equal(await customerAccessReleased(p), false);
  process.env.APP_ENV = "trial";
  process.env.NEXT_PUBLIC_FORM_MODE = "trial";
  process.env.TRIAL_ACCESS_REQUIRED = "true";
  for (const key of [
    "SUBSCRIPTIONS_ENABLED",
    "SUBSCRIPTION_REQUESTS_ENABLED",
    "SUBSCRIPTION_MAIL_LINKS_VERIFIED",
    "SUBSCRIPTION_FEEDBACK_ENABLED",
  ])
    process.env[key] = "false";
  process.env.TRIAL_ACCESS_USER = "fictional_trial";
  process.env.TRIAL_ACCESS_PASSWORD = randomBytes(32).toString("hex");
  const authorization =
    "Basic " +
    Buffer.from(process.env.TRIAL_ACCESS_USER + ":" + process.env.TRIAL_ACCESS_PASSWORD).toString(
      "base64",
    );
  const headers = { authorization };
  server = await acceptanceServer();
  await server.restart();
  for (const locale of ["en", "zh"]) {
    for (const page of ["request", "apply", "privacy", "terms"]) {
      const response = await fetch(`${acceptanceBase}/${locale}/${page}`, { headers });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("x-robots-tag")!, /noindex/);
    }
  }
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const before = await databaseFingerprints(pool);
  for (const kind of ["request", "apply"]) {
    const response = await fetch(acceptanceBase + "/api/intake", {
      method: "POST",
      headers: { ...headers, "content-type": "application/json" },
      body: JSON.stringify({ kind, fictional: true }),
    });
    assert.equal(response.status, 503);
    const result = await response.json();
    assert.equal(result.code, "INTAKE_DISABLED");
    assert.equal(result.saved, false);
    assert.match(response.headers.get("cache-control")!, /no-store/);
  }
  assert.equal((await fetch(acceptanceBase + "/en/request")).status, 401);
  for (const [path, method] of [
    ["/email-subscription", "GET"],
    ["/email-subscription", "HEAD"],
    ["/email-subscription", "POST"],
    ["/api/subscriptions/one-click", "POST"],
  ]) {
    const response = await fetch(acceptanceBase + path, { method });
    assert.equal(response.status, 401);
    assert.match(response.headers.get("cache-control")!, /no-store/);
    assert.match(response.headers.get("x-robots-tag")!, /noindex/);
  }
  await trialReadinessBrowser(headers, {
    signal: cancellation.signal,
    onReady: async ({ pid, profile }) => {
      const probe = process.env.HUA_TRIAL_CANCEL_PROBE ?? "";
      if (!/^[a-f0-9]{32}$/.test(probe)) return;
      const archive = resolve("..", "trial-readiness");
      mkdirSync(archive, { recursive: true, mode: 0o700 });
      publishTrialCheckpoint(resolve(archive, `cancel-${probe}.json`), {
        chrome: pid,
        profile,
        next: server!.processID(),
        integration: process.pid,
        database: new URL(process.env.DATABASE_URL!).pathname.slice(1),
        project: process.cwd(),
      });
      await new Promise<void>(() => undefined);
    },
  });
  assert.equal(await customerAccessReleased(p), false);
  assert.deepEqual(await databaseFingerprints(pool), before);
  console.log(
    "PASS readiness actual trial Next/HTTP gate, noindex, closed intake and all-table zero writes",
  );
} finally {
  await server?.close();
  await p.destroy();
  cancellation.dispose();
}
process.exit(0);
