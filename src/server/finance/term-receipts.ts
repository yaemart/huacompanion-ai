import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { digestCommand, digestReceipt } from "../../lib/finance/digest";
import { parseSafeReceipt } from "../../lib/finance/protocol";
import type { FinanceCommand, CustomerFundsCommand } from "../../lib/finance/types";
import { QuoteV3CommitUnknown } from "../business/quote-v3-transaction";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { financeStorage } from "./storage";
import { FinanceCommitUnknown } from "./transaction";
import { fail } from "./receipts";

export type Proposal = Extract<FinanceCommand, { action: "submit-terms" }>;
export type Consent = Extract<CustomerFundsCommand, { action: "sign-supplement" }>;
type Command = Proposal | Consent;

function signed(
  ctx: DeliveryContext,
  cmd: Command,
  objectID: number,
  revision: number,
  fact: string,
  event: number,
) {
  const result = parseSafeReceipt({
    action: cmd.action,
    operationKey: cmd.operationKey,
    objectID,
    revision,
    resultCode: "recorded",
  });
  return createHmac("sha256", ctx.p.secret)
    .update(JSON.stringify(["finance-supplement-v1", event, digestReceipt(cmd, result, fact)]))
    .digest("hex");
}
export async function recordTermEvent(
  ctx: DeliveryContext,
  cmd: Command,
  id: number,
  version: number,
  fact: string,
) {
  const staff = cmd.action === "submit-terms" ? cmd.expectedActorID : null;
  const customer = cmd.action === "sign-supplement" ? cmd.expectedCustomerID : null;
  const kind = staff ? "staff" : "customer";
  const actor = staff ?? customer;
  const input = digestCommand(cmd);
  const { rows } =
    await ctx.query(sql`INSERT INTO finance_events(actor_kind,actor_id,staff_id,customer_id,operation_key,action,input_digest,fact_digest)
    VALUES(${kind},${actor},${staff},${customer},${cmd.operationKey},${cmd.action},${input},${fact}) RETURNING id`);
  const event = Number(rows[0].id);
  const signature = signed(ctx, cmd, id, version, fact, event);
  await ctx.query(sql`INSERT INTO finance_receipts(actor_kind,actor_id,operation_key,action,input_digest,fact_digest,event_id,object_id,revision,result_code,signature)
    VALUES(${kind},${actor},${cmd.operationKey},${cmd.action},${input},${fact},${event},${id},${version},'recorded',${signature})`);
  return event;
}
export async function verifyTermEvent(
  ctx: DeliveryContext,
  cmd: Command,
  id: number,
  version: number,
  fact: string,
  event: number,
) {
  const staff = cmd.action === "submit-terms";
  const { rows } =
    await ctx.query(sql`SELECT signature FROM finance_receipts WHERE event_id=${event} AND object_id=${id} AND revision=${version}
    AND actor_kind=${staff ? "staff" : "customer"} AND actor_id=${staff ? cmd.expectedActorID : cmd.expectedCustomerID}
    AND action=${cmd.action} AND operation_key=${cmd.operationKey} AND result_code='recorded'
    AND input_digest=${digestCommand(cmd)} AND fact_digest=${fact}`);
  if (
    typeof rows[0]?.signature !== "string" ||
    !timingSafeEqual(
      Buffer.from(rows[0].signature),
      Buffer.from(signed(ctx, cmd, id, version, fact, event)),
    )
  )
    return fail(503);
}

export async function withTermReceipt<T extends object>(
  p: Payload,
  read: (ctx: DeliveryContext) => Promise<T | null>,
  write: (ctx: DeliveryContext) => Promise<T>,
) {
  let expected: T | undefined;
  try {
    await financeStorage(p, false, async (ctx) => {
      expected = (await read(ctx)) ?? (await write(ctx));
    });
  } catch (error) {
    if (!(error instanceof QuoteV3CommitUnknown) || !expected) throw error;
  }
  try {
    const verified = await financeStorage(p, true, read);
    if (verified && JSON.stringify(expected) === JSON.stringify(verified)) return verified;
  } catch {
    // The write may have committed. Recover only under its original key and identity.
  }
  throw new FinanceCommitUnknown();
}
