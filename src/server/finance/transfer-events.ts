import { createHash, createHmac } from "node:crypto";
import { isDeepStrictEqual as same } from "node:util";
import { sql } from "@payloadcms/db-postgres";
import { digestCommand, digestReceipt } from "../../lib/finance/digest";
import { parseFinance, parseCustomerFunds, parseSafeReceipt } from "../../lib/finance/protocol";
import type { Transfer, TransferConsent, CustomerFundsCommand } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { fail } from "./receipts";

export type Revocation = Extract<CustomerFundsCommand, { action: "revoke-transfer" }>;
export type Movement = Transfer | TransferConsent | Revocation;
export type Pair = {
  paymentKey: string;
  detail: string;
  creditKey: string;
  transferred: boolean;
  debit: string;
  credit: string;
  amount: number;
  paymentID: number;
  rootID: number;
  evidence: number;
};
export type Snapshot = { rights: number[]; pairs: Pair[] };

function seal(ctx: DeliveryContext, cmd: Movement, event: number, terms: number, snapshot: string) {
  const receipt = parseSafeReceipt({
    action: cmd.action,
    operationKey: cmd.operationKey,
    objectID: cmd.objectID ?? event,
    revision: cmd.expectedRevision + 1,
    resultCode: cmd.action === "revoke-transfer" ? "revoked" : "recorded",
  });
  const fact = createHash("sha256")
    .update(JSON.stringify(["finance-transfer-v1", event, terms, snapshot]))
    .digest("hex");
  const signature = createHmac("sha256", ctx.p.secret)
    .update(digestReceipt(cmd, receipt, fact))
    .digest("hex");
  return { receipt, fact, signature };
}

export async function appendMovement(
  ctx: DeliveryContext,
  cmd: Movement,
  terms: number,
  snapshot: Snapshot,
  staffGrant?: number,
  currentRights = snapshot.rights,
) {
  if (ctx.readOnly) return fail(503);
  const staff = cmd.action === "transfer" ? cmd.expectedActorID : null;
  const customer = cmd.action === "transfer" ? null : cmd.expectedCustomerID;
  const actor = staff ?? customer;
  const kind = staff ? "staff" : "customer";
  const input = digestCommand(cmd);
  const record = JSON.stringify(snapshot);
  const event = Number(
    (await ctx.query(sql`SELECT nextval(pg_get_serial_sequence('finance_events','id')) id`)).rows[0]
      .id,
  );
  const { receipt, fact, signature } = seal(ctx, cmd, event, terms, record);
  await ctx.query(sql`INSERT INTO finance_events(id,actor_kind,actor_id,staff_id,customer_id,operation_key,action,input_digest,fact_digest)
 VALUES(${event},${kind},${actor},${staff},${customer},${cmd.operationKey},${cmd.action},${input},${fact})`);
  await ctx.query(sql`INSERT INTO finance_transfer_events(event_id,consent_id,case_id,terms_id,command,snapshot)
 VALUES(${event},${cmd.objectID},${cmd.caseID},${terms},${JSON.stringify(cmd)}::jsonb,${record})`);
  if (cmd.action === "transfer") {
    for (const [i, p] of snapshot.pairs.entries()) {
      await ctx.query(sql`INSERT INTO finance_transfer_pairs(event_id,ordinal,payment_key,detail_id,previous_credit,credit_key,debit,credit,amount_minor)
   VALUES(${event},${i + 1},${p.paymentKey},${p.transferred ? null : p.detail},${p.transferred ? p.detail : null},
   ${p.creditKey},${p.debit},${p.credit},${p.amount})`);
    }
  }
  // A slow pair insert can cross any of the grants' exclusive deadlines.
  const grants = currentRights.slice(0, 2);
  if (cmd.action === "transfer") {
    if (!staffGrant) return fail(403);
    grants.push(staffGrant);
  }
  const ids = "{" + grants.join(",") + "}";
  const saved =
    await ctx.query(sql`INSERT INTO finance_receipts(actor_kind,actor_id,operation_key,action,input_digest,fact_digest,event_id,object_id,revision,result_code,signature)
 SELECT ${kind},${actor},${cmd.operationKey},${cmd.action},${input},${fact},${event},${receipt.objectID},${receipt.revision},${receipt.resultCode},${signature}
 WHERE ${cmd.action === "revoke-transfer" ? sql`true` : sql`clock_timestamp()<${cmd.expiresAt}::timestamptz`}
 AND clock_timestamp()<(SELECT min((g.command->>'expiresAt')::timestamptz) FROM finance_grants g
 WHERE g.id=ANY(${ids}::integer[]) AND NOT EXISTS(SELECT 1 FROM finance_grants r WHERE r.revokes=g.id)
 HAVING count(g.command->>'expiresAt')=${grants.length}) RETURNING id`);
  if (!saved.rows.length) return fail(409);
  return receipt;
}

export function exactConsent(consent: TransferConsent, cmd: Transfer | Revocation) {
  if (
    cmd.caseID !== consent.caseID ||
    cmd.consentDigest !== digestCommand(consent) ||
    cmd.expectedRevision !== 1
  )
    return false;
  if (cmd.action === "revoke-transfer")
    return cmd.expectedCustomerID === consent.expectedCustomerID;
  return (
    cmd.expectedCaseRevision === consent.expectedCaseRevision &&
    cmd.termsVersion === consent.termsVersion &&
    cmd.termsDigest === consent.termsDigest &&
    cmd.effectiveFingerprint === consent.effectiveFingerprint &&
    cmd.payerCustomerID === consent.payerCustomerID &&
    cmd.expiresAt === consent.expiresAt &&
    same(cmd.entries, consent.entries)
  );
}

async function load(ctx: DeliveryContext, event: number) {
  const { rows } =
    await ctx.query(sql`SELECT t.*,r.signature,r.object_id,r.revision,r.result_code,r.action,r.actor_kind,r.actor_id,
 r.operation_key,r.input_digest,r.fact_digest FROM finance_transfer_events t JOIN finance_receipts r USING(event_id)
 WHERE t.event_id=${event}`);
  const row = rows[0];
  if (!row) return fail(503);
  const cmd =
    row.actor_kind === "customer" ? parseCustomerFunds(row.command) : parseFinance(row.command);
  if (
    cmd.action !== "authorize-transfer" &&
    cmd.action !== "transfer" &&
    cmd.action !== "revoke-transfer"
  )
    return fail(503);
  const terms = Number(row.terms_id);
  const { receipt, fact, signature } = seal(ctx, cmd, event, terms, String(row.snapshot));
  if (
    row.case_id !== cmd.caseID ||
    row.consent_id !== cmd.objectID ||
    row.action !== cmd.action ||
    row.operation_key !== cmd.operationKey ||
    row.actor_id !== (cmd.action === "transfer" ? cmd.expectedActorID : cmd.expectedCustomerID) ||
    row.input_digest !== digestCommand(cmd) ||
    row.fact_digest !== fact ||
    row.signature !== signature ||
    row.object_id !== receipt.objectID ||
    Number(row.revision) !== receipt.revision ||
    row.result_code !== receipt.resultCode
  )
    return fail(503);
  const snapshot: Snapshot = JSON.parse(String(row.snapshot));
  const pairs = (
    await ctx.query(
      sql`SELECT * FROM finance_transfer_pairs WHERE event_id=${event} ORDER BY ordinal`,
    )
  ).rows;
  if (pairs.length !== (cmd.action === "transfer" ? snapshot.pairs.length : 0)) return fail(503);
  for (const [i, r] of pairs.entries()) {
    const p = snapshot.pairs[i];
    if (
      r.ordinal !== i + 1 ||
      r.payment_key !== p.paymentKey ||
      r.detail_id !== (p.transferred ? null : p.detail) ||
      r.previous_credit !== (p.transferred ? p.detail : null) ||
      r.credit_key !== p.creditKey ||
      r.debit !== p.debit ||
      r.credit !== p.credit ||
      BigInt(String(r.amount_minor)) !== BigInt(p.amount)
    )
      return fail(503);
  }
  return { cmd, terms, snapshot, receipt };
}
export async function movementEvent(ctx: DeliveryContext, event: number) {
  const result = await load(ctx, event);
  const { cmd, terms, snapshot } = result;
  if (cmd.action !== "authorize-transfer") {
    const prior = await load(ctx, cmd.objectID);
    if (
      prior.cmd.action !== "authorize-transfer" ||
      terms !== prior.terms ||
      !exactConsent(prior.cmd, cmd) ||
      !same(snapshot, prior.snapshot)
    )
      return fail(503);
  }
  return result;
}
