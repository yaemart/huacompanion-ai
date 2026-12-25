import { randomUUID } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import { digestOutflow } from "../../lib/finance/digest";
import { parseOutflowReceipt } from "../../lib/finance/outflow-protocol";
import type { OutflowCommand } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { OutflowScope } from "./outflow-access";
import { outflowFacts, signOutflow, type SignedOutflow } from "./outflow-history";
import { fail } from "./receipts";

// The event, typed parts, sealed projection and receipt share a single transaction.
export async function appendOutflow(
  ctx: DeliveryContext,
  scope: OutflowScope,
  cmd: OutflowCommand,
  previous: SignedOutflow | undefined,
  fact: string,
  metadata: object,
  writeParts: (event: number) => Promise<void>,
  authorityExpiresAt?: string,
) {
  if (ctx.readOnly || scope.caseID !== cmd.caseID || scope.action !== cmd.action) return fail(403);
  const { caseID, termsID, actorID, kind } = scope;
  const { operationKey, action } = cmd;
  const input = digestOutflow(cmd);
  const { query } = ctx;
  const event = Number(
    (
      await query(sql`INSERT INTO finance_events(actor_kind,actor_id,staff_id,customer_id,operation_key,action,input_digest,fact_digest)
 VALUES(${kind},${actorID},${kind === "staff" ? actorID : null},${kind === "customer" ? actorID : null},${operationKey},${action},${input},${fact}) RETURNING id`)
    ).rows[0].id,
  );
  const prior = previous?.facts.header;
  const revision = cmd.expectedRevision + 1;
  const result = parseOutflowReceipt({
    protocol: cmd.protocol,
    action,
    operationKey,
    objectID: cmd.objectID ?? event,
    revision,
    resultCode: "recorded",
  });
  const stored = JSON.stringify({ ...metadata, ...cmd });
  await query(sql`INSERT INTO finance_outflows(event_id,action,case_id,terms_id,object_key,revision,previous_id,command)
 VALUES(${event},${action},${caseID},${termsID},${prior?.object_key ?? randomUUID()},${revision},${prior?.id ?? null},${stored}::jsonb)`);
  await writeParts(event);
  const signature = signOutflow(ctx, cmd, result, event, fact, await outflowFacts(ctx, event));
  const valid = authorityExpiresAt
    ? sql`clock_timestamp()<${authorityExpiresAt}::timestamptz`
    : action === "propose-refund" ||
        action === "agree-refund" ||
        action === "approve-refund" ||
        action === "propose-settlement" ||
        action === "approve-settlement"
      ? sql`clock_timestamp()<${cmd.expiresAt}::timestamptz`
      : sql`true`;
  const receipt =
    await query(sql`INSERT INTO finance_receipts(event_id,actor_kind,actor_id,operation_key,action,input_digest,fact_digest,object_id,revision,result_code,signature)
 SELECT ${event},${kind},${actorID},${operationKey},${action},${input},${fact},${result.objectID},${revision},'recorded',${signature} WHERE ${valid} RETURNING id`);
  if (!receipt.rows.length) return fail(409);
  return result;
}
