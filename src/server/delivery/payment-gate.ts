import { fundsGate, type GatePhase } from "../finance/gate";
import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import { catalogInstant } from "../../lib/quote-time";
import {
  quoteV3Choice,
  quoteV3Digest,
  quoteV3Shape,
  quoteV3UUID,
  quoteV3Integer,
} from "../../lib/quote-v3-contract";
import { deliveryEnvironmentMatches } from "./transaction";
import { id, type ItemInput } from "./resource-contract";
import type { DeliveryContext } from "./resource-transaction";

const proof = quoteV3Shape({
  caseID: id,
  itemID: id,
  quoteID: id,
  quoteRevision: quoteV3Integer(),
  lineId: quoteV3UUID,
  contractFingerprint: quoteV3Digest,
  state: quoteV3Choice(["no-prepayment", "verified", "revoked"] as const),
  validUntil: catalogInstant,
});
export type PaymentTarget = Pick<
  ItemInput,
  "caseID" | "itemID" | "quoteID" | "quoteRevision" | "lineId" | "contractFingerprint"
>;

// Legacy fixtures remain available only to the isolated delivery-only runner.
// Read the newest assertion even on revocation; never fall back to an older approval.
export async function paymentGate(
  ctx: DeliveryContext,
  target: PaymentTarget,
  now: string,
  phase: GatePhase = "schedule",
) {
  const { p, query } = ctx;
  const token = process.env.HUA_DELIVERY_STORAGE_RUN_ID;
  if (
    process.env.HUA_FINANCE_STORAGE_RUN_ID !== undefined ||
    process.env.HUA_FINANCE_SOURCE !== undefined ||
    process.env.HUA_FINANCE_PURPOSE !== undefined
  )
    return fundsGate(ctx, target, phase, now);
  if (!token || !deliveryEnvironmentMatches()) return { payment: "pending" as const };
  const available = await query(sql`SELECT delivery_storage_owner(${token}) AND
    NOT EXISTS (SELECT 1 FROM pg_db_role_setting s JOIN pg_database d ON d.oid=s.setdatabase,
      unnest(s.setconfig) setting WHERE d.datname=current_database()
      AND starts_with(setting,'hua.finance_owner=')) AND
    to_regclass('public.fixture_delivery_clearance') IS NOT NULL AS ok`);
  if (!available.rows[0].ok) return { payment: "pending" as const };
  const row = (
    await query(sql`SELECT id,body,signature FROM public.fixture_delivery_clearance
    WHERE item_id=${target.itemID} ORDER BY id DESC LIMIT 1`)
  ).rows[0];
  if (row && typeof row.body === "string") {
    try {
      const value = proof(JSON.parse(row.body));
      const expected = createHmac("sha256", p.secret)
        .update(JSON.stringify(["delivery-fixture-v1", token, value]))
        .digest();
      if (
        timingSafeEqual(expected, Buffer.from(quoteV3Digest(row.signature), "hex")) &&
        value.caseID === target.caseID &&
        value.itemID === target.itemID &&
        value.quoteID === target.quoteID &&
        value.quoteRevision === target.quoteRevision &&
        value.lineId === target.lineId &&
        value.contractFingerprint === target.contractFingerprint &&
        value.validUntil > now &&
        value.state !== "revoked"
      )
        return { payment: value.state, proofID: id(row.id) };
    } catch {
      // A malformed assertion cannot authorize release.
    }
  }
  return { payment: "pending" as const };
}
