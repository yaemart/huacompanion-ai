import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type pg from "pg";
import { databaseFingerprints } from "./database-fingerprints";
import type { quoteCommandChecks } from "./quote-command-checks";
import type { quoteV3Action } from "../../src/server/business/quote-v3-service";

export async function quoteCommandLimit(
  x: Awaited<ReturnType<typeof quoteCommandChecks>>,
  db: pg.Client,
  action: typeof quoteV3Action,
) {
  const { f } = x;
  const stats = (
    await db.query(
      "SELECT count(*)::int n,max(revision) version FROM service_quotes WHERE service_case_id=$1",
      [f.own.c.id],
    )
  ).rows[0];
  await db.query(
    `INSERT INTO service_quotes
    (service_case_id,dedupe,revision,status,title,scope,included,excluded,terms,currency,lines,total_minor,expires_at,created_by_id)
    SELECT q.service_case_id,$1||':'||n,($2::numeric+n),'draft',q.title,q.scope,q.included,q.excluded,q.terms,
      q.currency,q.lines,q.total_minor,q.expires_at,q.created_by_id
    FROM service_quotes q CROSS JOIN generate_series(1,$3::int) n WHERE q.id=$4`,
    [randomUUID(), stats.version, 100 - stats.n, f.own.quote.id],
  );
  const before = await databaseFingerprints(db);
  const sequence = (await db.query("SELECT last_value,is_called FROM service_quotes_id_seq")).rows;
  const body = await x.freshBody();
  body.quote.lines[0].priceID = x.replacement.id;
  await assert.rejects(() => action(f.p, f.actor, body), { status: 409 });
  assert.deepEqual(await databaseFingerprints(db), before);
  assert.deepEqual(
    (await db.query("SELECT last_value,is_called FROM service_quotes_id_seq")).rows,
    sequence,
  );
  console.log(
    "PASS B07 100-version ceiling counts legacy and format3, refusal precedes real ID reservation and writes",
  );
}
