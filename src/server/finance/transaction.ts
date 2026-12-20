import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { CrmError } from "../../lib/crm";
import { digestCommand } from "../../lib/finance/digest";
import type { FinanceCommand, FinanceReceipt } from "../../lib/finance/types";
import { QuoteV3CommitUnknown } from "../business/quote-v3-transaction";
import type { CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { financeStorage } from "./storage";
import { authorizeGrant, appendGrant, grantAdministrator } from "./grants";
import { fail, grantCommand, recordGrant, verifyGrant, type GrantCommand } from "./receipts";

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
  if (!rows.length) return null;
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

// In-transaction subcommands never open another connection or commit the caller's transaction.
export async function grantInTransaction(
  ctx: DeliveryContext,
  user: CrmActor,
  input: FinanceCommand,
) {
  if (ctx.readOnly) return fail(503);
  const cmd = grantCommand(input);
  const scope = await authorizeGrant(ctx, user, cmd);
  const prior = await existingGrant(ctx, user, cmd.operationKey, cmd);
  if (prior) return prior;
  const id = await appendGrant(ctx, cmd, scope);
  return recordGrant(ctx, cmd, id);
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
