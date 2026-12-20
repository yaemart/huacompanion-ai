import { verifyAmendmentBinding } from "../finance/amendment-history";
import { sql } from "@payloadcms/db-postgres";
import { isDeepStrictEqual } from "node:util";
import { decisionSeal } from "./decision-transaction";
import { history } from "./amendment-store";
import type { DeliveryContext } from "./resource-transaction";
import type { LifecycleCommand } from "./amendment-contract";
import { resourceFail as fail, id } from "./resource-contract";
import { verifyGrant } from "./decision-grants";

export type ActionContext = DeliveryContext & { teamID: number };
type Assignment = { lineId: string; itemID: number };
type RecordData = {
  cmd: LifecycleCommand;
  prior: string;
  at: string;
  sessionID: number | null;
  grantID: number | null;
  assigned: Assignment[];
};
function signature(ctx: DeliveryContext, row: Record<string, unknown>) {
  return decisionSeal(ctx.p, "amendment-lifecycle-v1", [
    row.id,
    row.service_case_id,
    row.amendment_id,
    row.revision,
    row.status,
    row.staff_id,
    row.customer_id,
    row.operation_key,
    row.fingerprint,
    row.previous_fingerprint,
    row.record,
  ]);
}
function verified(ctx: DeliveryContext, row: Record<string, unknown>) {
  if (signature(ctx, row) !== row.signature) return fail(503);
  return JSON.parse(String(row.record)) as RecordData;
}
export async function lifecycle(ctx: ActionContext, caseID: number, amendmentID: number) {
  const stored = await history(ctx, caseID, amendmentID);
  const { rows } = await ctx.query(
    sql`SELECT * FROM delivery_amendment_actions WHERE service_case_id=${caseID} AND amendment_id=${amendmentID} ORDER BY revision`,
  );
  let { status, prior, revision } = stored;
  let last: RecordData | null = null;
  for (const row of rows) {
    const record = verified(ctx, row);
    if (
      record.prior !== prior ||
      row.revision !== revision + 1 ||
      row.fingerprint !== stored.material.fingerprint ||
      (revision === 3 ? status !== "approved" : status !== "sent")
    )
      return fail(503);
    if (record.grantID !== null) {
      const grant = (
        await ctx.query(
          sql`SELECT * FROM delivery_decision_grants WHERE id=${record.grantID} AND customer_id=${row.customer_id} AND service_case_id=${caseID}`,
        )
      ).rows[0];
      if (!grant) return fail(503);
      const authority = verifyGrant(ctx.p, grant);
      if (
        authority.cmd.action !== "grant" ||
        authority.at > record.at ||
        authority.cmd.validUntil <= record.at
      )
        return fail(503);
    }
    last = record;
    revision++;
    status = String(row.status);
    prior = String(row.signature);
  }
  return { ...stored, status, prior, revision, last };
}
export async function actionReceipt(ctx: ActionContext, cmd: LifecycleCommand) {
  if (
    "expectedActorID" in cmd &&
    (
      await ctx.query(
        sql`SELECT 1 FROM delivery_amendment_events WHERE staff_id=${cmd.expectedActorID} AND operation_key=${cmd.operationKey}`,
      )
    ).rows.length
  )
    return fail();
  const actor =
    "expectedActorID" in cmd
      ? sql`staff_id=${cmd.expectedActorID}`
      : sql`customer_id=${cmd.expectedCustomerID}`;
  const row = (
    await ctx.query(
      sql`SELECT * FROM delivery_amendment_actions WHERE ${actor} AND operation_key=${cmd.operationKey}`,
    )
  ).rows[0];
  if (!row) return null;
  if (!isDeepStrictEqual(verified(ctx, row).cmd, cmd)) return fail();
  const stored = await lifecycle(ctx, cmd.caseID, cmd.amendmentID);
  if (stored.material.finance && cmd.action === "confirm")
    await verifyAmendmentBinding(ctx, id(row.id));
  return {
    caseID: cmd.caseID,
    amendmentID: cmd.amendmentID,
    revision: id(row.revision),
    status: String(row.status),
    fingerprint: cmd.fingerprint,
  };
}
export async function appendAction(
  ctx: ActionContext,
  cmd: LifecycleCommand,
  stored: Awaited<ReturnType<typeof lifecycle>>,
  at: string,
  sessionID: number | null = null,
  grantID: number | null = null,
) {
  const assigned: Assignment[] = [];
  if (cmd.action === "confirm") {
    for (const line of stored.material.bundle?.quote.lines ?? []) {
      const itemID = id(
        (await ctx.query(sql`SELECT nextval('delivery_items_id_seq')::int id`)).rows[0].id,
      );
      assigned.push({ lineId: line.lineId, itemID });
    }
  }
  const eventID = id(
    (await ctx.query(sql`SELECT nextval('delivery_amendment_actions_id_seq')::int id`)).rows[0].id,
  );
  const record = JSON.stringify({
    cmd,
    at,
    prior: stored.prior,
    sessionID,
    grantID,
    assigned,
  } satisfies RecordData);
  const status = { send: "sent", withdraw: "withdrawn", confirm: "confirmed", decline: "declined" }[
    cmd.action
  ];
  const staff = "expectedActorID" in cmd ? cmd.expectedActorID : null;
  const customer = "expectedCustomerID" in cmd ? cmd.expectedCustomerID : null;
  const revision = stored.revision + 1;
  const mac = signature(ctx, {
    id: eventID,
    service_case_id: cmd.caseID,
    amendment_id: cmd.amendmentID,
    revision,
    status,
    staff_id: staff,
    customer_id: customer,
    operation_key: cmd.operationKey,
    fingerprint: cmd.fingerprint,
    previous_fingerprint: cmd.previousFingerprint,
    record,
  });
  await ctx.query(sql`INSERT INTO delivery_amendment_actions
 (id,service_case_id,amendment_id,revision,status,staff_id,customer_id,operation_key,fingerprint,previous_fingerprint,record,signature)
 VALUES(${eventID},${cmd.caseID},${cmd.amendmentID},${revision},${status},${staff},${customer},${cmd.operationKey},${cmd.fingerprint},${cmd.previousFingerprint},${record},${mac})`);
  return eventID;
}
