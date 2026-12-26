import { authorizeOutflowReceipt } from "./outflow-access";
import { paymentActor } from "./payment-scope";
import type { FinancePrincipal } from "./commands";
import { safeOutflowReceipt } from "../../lib/finance/outflow-protocol";
import { financeRunID } from "../../../scripts/lib/finance-target.mjs";
import { deliveryEnvironmentMatches } from "../delivery/transaction";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { CrmError } from "../../lib/crm";
import { digestCommand, digestOutflow } from "../../lib/finance/digest";
import type { FinanceCommand, FinanceReceipt, OutflowCommand } from "../../lib/finance/types";
import { QuoteV3CommitUnknown } from "../business/quote-v3-transaction";
import type { CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { financeStorage, assertFinanceOwner } from "./storage";
import { authorizeGrant, appendGrant, grantAdministrator } from "./grants";
import {
  fail,
  outflowSource,
  grantCommand,
  recordGrant,
  rejectOtherAction,
  verifyGrant,
  type GrantCommand,
} from "./receipts";

export class FinanceCommitUnknown extends CrmError {
  readonly outcome = "commit-unknown";
  constructor() {
    super("请仅核对原请求及原键", 503);
  }
}

export async function protectedFinance<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    if (error instanceof CrmError) throw error;
    return fail(503);
  }
}

export async function existingGrant(
  ctx: DeliveryContext,
  user: CrmActor,
  key: string,
  input?: GrantCommand,
) {
  const actor = await grantAdministrator(ctx, user, true);
  const { rows } =
    await ctx.query(sql`SELECT id FROM finance_grants WHERE actor_id=${actor.id} AND team_id=${actor.team}
   AND provider_id IS NOT DISTINCT FROM ${actor.provider} AND command->>'operationKey'=${key}`);
  if (!rows.length) {
    if (input) await rejectOtherAction(ctx, "staff", actor.id, key, input.action);
    return null;
  }
  const stored = await verifyGrant(ctx, Number(rows[0].id));
  const scope = await authorizeGrant(ctx, user, stored.cmd, true);
  if (
    !stored.readable ||
    (stored.sources.length && !scope.sources.some((id) => stored.sources.includes(id)))
  )
    return fail(404);
  if (input && digestCommand(stored.cmd) !== digestCommand(input)) return fail(409);
  return stored.result;
}

export async function prepareFinanceWrite(ctx: DeliveryContext) {
  if (ctx.readOnly) return fail(503);
  // A quote caller already owns the global locks. Reuse its session and validate the isolated
  // database before enabling the same transaction-local guards as the standalone writer.
  await assertFinanceOwner(ctx);
  const run = financeRunID();
  if (!deliveryEnvironmentMatches()) return fail(503);
  await ctx.query(
    sql`SELECT set_config('hua.delivery_run',${run},true),set_config('hua.finance_run',${run},true)`,
  );
  return run;
}

// In-transaction subcommands never open another connection or commit the caller's transaction.
export async function grantInTransaction(
  ctx: DeliveryContext,
  user: CrmActor,
  input: FinanceCommand,
) {
  const run = await prepareFinanceWrite(ctx);
  const cmd = grantCommand(input);
  const scope = await authorizeGrant(ctx, user, cmd);
  const prior = await existingGrant(ctx, user, cmd.operationKey, cmd);
  const result = prior ?? (await recordGrant(ctx, cmd, await appendGrant(ctx, cmd, scope)));
  await assertFinanceOwner(ctx);
  if (financeRunID() !== run) return fail(503);
  return result;
}

export async function submitGrant(p: Payload, user: CrmActor, cmd: GrantCommand) {
  let expected: FinanceReceipt | undefined;
  try {
    await financeStorage(p, false, async (ctx) => {
      expected = await grantInTransaction(ctx, user, cmd);
    });
  } catch (error) {
    if (!(error instanceof QuoteV3CommitUnknown) || !expected) throw error;
  }
  try {
    const proof = await financeStorage(p, true, (ctx) =>
      existingGrant(ctx, user, cmd.operationKey, cmd),
    );
    if (proof && JSON.stringify(proof) === JSON.stringify(expected)) return proof;
  } catch {
    // Post-commit read failures cannot authorize another write.
  }
  throw new FinanceCommitUnknown();
}

export async function findOutflowReceipt(
  ctx: DeliveryContext,
  principal: FinancePrincipal,
  key: string,
  input?: OutflowCommand,
) {
  const id = await paymentActor(ctx, principal);
  const source = await outflowSource(ctx, principal.kind, id, key, input !== undefined);
  if (!source) return null;
  // Authorize the stored action before disclosing whether a submitted action differs.
  let receipt;
  try {
    receipt = await authorizeOutflowReceipt(ctx, principal, source.caseID, source.eventID);
  } catch (error) {
    if (error instanceof CrmError && (error.status === 403 || error.status === 409))
      return fail(404);
    throw error;
  }
  if (input && (receipt.action !== input.action || source.digest !== digestOutflow(input)))
    return fail(409);
  return { ...source, receipt: safeOutflowReceipt(receipt) };
}

export async function existingOutflow(
  ctx: DeliveryContext,
  principal: FinancePrincipal,
  key: string,
) {
  return (await findOutflowReceipt(ctx, principal, key))?.receipt ?? fail(404);
}
