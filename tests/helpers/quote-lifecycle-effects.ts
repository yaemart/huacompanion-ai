import assert from "node:assert/strict";
import type { Payload } from "payload";
import type pg from "pg";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { quoteLifecycleFixture } from "./quote-lifecycle-fixture";
import { businessCustomer, businessGrant } from "./customer-business-fixture";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteLifecycleEffects(p: Payload, db: pg.Client) {
  async function fixture() {
    const x = await quoteLifecycleFixture(p, false);
    const customer = await businessCustomer(p);
    await p.updateGlobal({ slug: "customer-settings", data: { enabled: true } });
    await businessGrant(p, x.f.admin, customer.account.id, "service-case", x.saved.case, "view");
    await p.updateGlobal({
      slug: "workflow-settings",
      data: { enabledEvents: ["quote-sent", "case-stage"], emailEnabled: true },
    });
    return { ...x, customer };
  }
  for (const target of [
    "old-quote",
    "new-quote",
    "service-cases",
    "service-events",
    "workflow-events",
    "workflow-tasks",
    "workflow-customer-notifications",
    "workflow-notifications",
    "workflow-mail-jobs",
    "service-quote-v3-receipts",
  ]) {
    const x = await fixture();
    const body = await x.send();
    const before = await databaseFingerprints(db);
    const update = p.db.updateOne.bind(p.db),
      create = p.db.create.bind(p.db);
    let hit = false;
    p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
      const value = await update(args);
      if (
        args.collection === target ||
        (args.collection === "service-quotes" &&
          ((target === "old-quote" && Number(args.id) === x.f.own.quote.id) ||
            (target === "new-quote" && Number(args.id) === x.quote.id)))
      ) {
        hit = true;
        throw Error("LIFECYCLE_PRIVATE_POST_WRITE");
      }
      return value;
    }) as typeof update;
    p.db.create = (async (args: Parameters<typeof create>[0]) => {
      const value = await create(args);
      if (args.collection === target) {
        hit = true;
        throw Error("LIFECYCLE_PRIVATE_POST_WRITE");
      }
      return value;
    }) as typeof create;
    try {
      await assert.rejects(
        () => quoteV3Action(p, x.f.actor, body),
        (error: unknown) => {
          assert.equal((error as { status: number }).status, 503);
          assert.doesNotMatch(String(error), /PRIVATE|cost|成本/);
          return true;
        },
      );
      assert.equal(hit, true, target + " actual write boundary must be reached");
    } finally {
      p.db.updateOne = update;
      p.db.create = create;
    }
    assert.deepEqual(await databaseFingerprints(db), before, target + " rolls back all rows");
  }
  console.log(
    "PASS B09 ten actual write failures roll back old/new quotes, case, event, workflow tasks/notices/mail and receipt",
  );
  const x = await fixture();
  const before = await databaseFingerprints(db);
  const body = await x.send();
  const update = p.db.updateOne.bind(p.db),
    create = p.db.create.bind(p.db);
  const transactionIDs = new Set<unknown>();
  p.db.updateOne = (async (args: Parameters<typeof update>[0]) => {
    transactionIDs.add(await args.req?.transactionID);
    return update(args);
  }) as typeof update;
  p.db.create = (async (args: Parameters<typeof create>[0]) => {
    transactionIDs.add(await args.req?.transactionID);
    return create(args);
  }) as typeof create;
  let saved;
  try {
    saved = await quoteV3Action(p, x.f.actor, body);
  } finally {
    p.db.updateOne = update;
    p.db.create = create;
  }
  assert.equal(transactionIDs.size, 1);
  assert.equal(transactionIDs.has(undefined), false);
  const event = (
    await db.query("SELECT * FROM workflow_events WHERE key=$1", [`business:${saved.eventID}`])
  ).rows;
  assert.equal(event.length, 1);
  const customers = (
    await db.query("SELECT * FROM workflow_customer_notifications WHERE service_case_id=$1", [
      x.saved.case,
    ])
  ).rows;
  const staff = (
    await db.query("SELECT * FROM workflow_notifications WHERE event_id=$1", [event[0].id])
  ).rows;
  assert.equal(customers.length, 1);
  assert.equal(customers[0].customer_id, x.customer.account.id);
  assert.equal(customers[0].title, "Business update");
  assert.equal(staff.length, 1);
  const mail = (
    await db.query(
      "SELECT * FROM workflow_mail_jobs WHERE customer_notification_id=$1 OR notification_id=$2",
      [customers[0].id, staff[0].id],
    )
  ).rows;
  assert.equal(mail.length, 2);
  assert.ok(
    mail.every((row) => row.status === "queued" && (row.attempts === 0 || row.attempts === "0")),
    JSON.stringify(mail.map(({ status, attempts }) => ({ status, attempts }))),
  );
  const after = await databaseFingerprints(db);
  const privateRows = (rows: typeof before) =>
    rows.filter((row) =>
      /service_quote_(catalog_links|cost_snapshots|v3_review_proofs)$/.test(row.table),
    );
  assert.deepEqual(privateRows(after), privateRows(before));
  for (const table of [
    "workflow_events",
    "workflow_tasks",
    "workflow_notifications",
    "workflow_customer_notifications",
    "workflow_mail_jobs",
  ]) {
    const text = JSON.stringify((await db.query(`SELECT row_to_json(t) row FROM ${table} t`)).rows);
    assert.doesNotMatch(
      text,
      /REVIEW_PRIVATE|ADJUST_PRIVATE|COST_ONLY|PRIVATE_PARTY|unknownCost|privateIntentDigest|costDigest|completeness/,
    );
  }
  assert.deepEqual(await quoteV3Action(p, x.f.actor, body), { ...saved, duplicate: true });
  assert.deepEqual(await databaseFingerprints(db), after);
  console.log(
    "PASS B09 all lifecycle/workflow writes share one transaction; scoped generic notices and queued-only mail are private and original-key once",
  );
}
