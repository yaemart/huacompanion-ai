import { sql } from "@payloadcms/db-postgres";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { assertFinanceOwner } from "../finance/storage";
import { previewFundsUpgrade } from "../finance/upgrade-preview";
import { checkOperatingVersion, migrationOwner, requireStorageRehearsal, schemaV1 } from "./schema";
import type { Context } from "./store";

// Only the isolated runner supplies the non-login DDL owner. Run inside
// financeStorage so a failed upgrade rolls back, including role changes.
export async function upgradeOperating(tx: DeliveryContext) {
  const owner = migrationOwner();
  await assertFinanceOwner(tx);
  await tx.query(sql`SELECT pg_advisory_xact_lock(726287)`);
  const { rows } = await tx.query(sql`SELECT to_regnamespace('operating') IS NULL AS fresh
    FROM pg_roles WHERE rolname=${owner} AND NOT rolcanlogin AND NOT rolsuper`);
  if (!rows.length) throw new Error("Missing isolated migration owner");
  if (rows[0].fresh) {
    const role = sql.identifier(owner);
    await tx.query(sql`CREATE SCHEMA operating AUTHORIZATION ${role}`);
    await tx.query(
      sql`GRANT REFERENCES ON public.teams,public.finance_roster,public.finance_outflows TO ${role}`,
    );
    await tx.query(sql`SET LOCAL ROLE ${role}`);
    await tx.query(sql.raw(schemaV1));
    await tx.query(sql`RESET ROLE`);
  }
  await checkOperatingVersion(tx, false);
}

// Reuse the ledger's signed, actor-bound high-water mark and source digest.
// A signed transaction does not establish that labor or costs are complete.
export async function previewOperatingUpgrade(ctx: Context, limit: number, cursor?: unknown) {
  requireStorageRehearsal();
  migrationOwner();
  const page = await previewFundsUpgrade(ctx.p, ctx.user, limit, cursor);
  return {
    rows: page.rows.map(({ caseID, sourceDigest, reason }) => ({
      caseID,
      sourceDigest,
      gaps: reason ? [reason, "missing-cost"] : ["missing-cost"],
    })),
    next: page.next,
  };
}
