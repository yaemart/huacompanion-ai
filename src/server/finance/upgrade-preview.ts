import { createHmac, timingSafeEqual } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { financeRunID } from "../../../scripts/lib/finance-target.mjs";
import { CrmError } from "../../lib/crm";
import {
  quoteV3Digest,
  quoteV3Integer,
  quoteV3Shape,
  validateQuoteV3Stored,
} from "../../lib/quote-v3-contract";
import type { CrmActor } from "../crm/access";
import { deliveryEvidence } from "../delivery/pending-evidence";
import { effectiveContract } from "../delivery/effective-contract";
import { id, parse } from "../delivery/resource-contract";
import { grantAdministrator } from "./grants";
import { financeStorage } from "./storage";
import { fail } from "./receipts";
import { signedOutflows } from "./outflow-history";
import { allocationSource } from "./allocation-source";

const checkpoint = quoteV3Shape({
  after: id,
  through: id,
  digest: quoteV3Digest,
  seal: quoteV3Digest,
});
type UpgradeRow = {
  caseID: number;
  caseRevision: number;
  quoteID: number | null;
  quoteRevision: number | null;
  state: "review" | "signed";
  reason: "missing-terms" | "unverified" | "legacy" | "not-confirmed" | null;
  sourceDigest: string;
};
export type UpgradePage = { rows: UpgradeRow[]; next: ReturnType<typeof checkpoint> | null };

// Inventory is an administrative review of one team's sources, never an import of money.
export async function previewFundsUpgrade(
  p: Payload,
  user: CrmActor,
  limit: number,
  cursor?: unknown,
): Promise<UpgradePage> {
  const size = parse(quoteV3Integer(100), limit);
  const resume = cursor === undefined ? null : parse(checkpoint, cursor);
  return financeStorage(p, true, async (ctx) => {
    const scope = await grantAdministrator(ctx, user);
    if (scope.provider !== null) return fail(403);
    const seal = (after: number, through: number, digest: string) =>
      createHmac("sha256", p.secret)
        .update(
          JSON.stringify([
            "finance-preview-v2",
            financeRunID(),
            scope.id,
            scope.person,
            scope.team,
            after,
            through,
            digest,
          ]),
        )
        .digest("hex");
    if (
      resume &&
      (resume.after >= resume.through ||
        !timingSafeEqual(
          Buffer.from(resume.seal),
          Buffer.from(seal(resume.after, resume.through, resume.digest)),
        ))
    )
      return fail(400);
    const through =
      resume?.through ??
      Number(
        (
          await ctx.query(sql`SELECT coalesce(max(c.id),0) AS last
FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id WHERE i.team_id=${scope.team}`)
        ).rows[0].last,
      );
    // Freeze membership by primary key and reject mixed snapshots, including
    // new attempts on a case returned on an earlier page.
    const sourceFields = sql`jsonb_build_array(to_jsonb(c),to_jsonb(q),
 (SELECT jsonb_agg(to_jsonb(k) ORDER BY k.id) FROM service_quote_cost_snapshots k WHERE k.quote_id=q.id),
 (SELECT jsonb_agg(to_jsonb(a) ORDER BY a.id) FROM delivery_amendment_actions a WHERE a.service_case_id=c.id),
 (SELECT jsonb_agg(to_jsonb(d) ORDER BY d.id) FROM delivery_decisions d WHERE d.service_case_id=c.id),
 (SELECT jsonb_agg(to_jsonb(t) ORDER BY t.id) FROM finance_terms t WHERE t.case_id=c.id),
 (SELECT to_jsonb(b) FROM finance_term_bindings b WHERE b.quote_id=q.id),
 (SELECT jsonb_agg(jsonb_build_array(to_jsonb(o),r.input_digest,r.fact_digest,r.signature) ORDER BY o.event_id)
 FROM finance_outflows o LEFT JOIN finance_receipts r ON r.event_id=o.event_id WHERE o.case_id=c.id),
 (SELECT jsonb_agg(jsonb_build_array(to_jsonb(m),r.signature,
  (SELECT jsonb_agg(to_jsonb(pair) ORDER BY pair.ordinal) FROM finance_transfer_pairs pair WHERE pair.event_id=m.event_id)) ORDER BY m.event_id)
 FROM finance_transfer_events m LEFT JOIN finance_receipts r USING(event_id) WHERE m.case_id=c.id),
 (SELECT jsonb_agg(jsonb_build_array(to_jsonb(a),r.signature) ORDER BY a.event_id)
 FROM finance_adjustments a LEFT JOIN finance_receipts r USING(event_id) WHERE a.case_id=c.id OR a.target_case_id=c.id),
 (SELECT jsonb_agg(to_jsonb(b) ORDER BY b.id) FROM finance_allocation_batches b WHERE b.case_id=c.id),
 (SELECT jsonb_agg(jsonb_build_array(to_jsonb(p),to_jsonb(v),to_jsonb(root)) ORDER BY p.id)
 FROM finance_payments p LEFT JOIN finance_payment_reviews v ON v.payment_id=p.id
 LEFT JOIN finance_payment_roots root ON root.payment_id=p.id WHERE p.case_id=c.id))`;
    const sources = sql`FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id
LEFT JOIN service_quotes q ON q.id=coalesce(c.accepted_quote_id,c.latest_quote_id) AND q.service_case_id=c.id
 WHERE i.team_id=${scope.team} AND c.id<=${through}`;
    async function inventory() {
      const result = await ctx.query(sql`SELECT encode(sha256(convert_to(coalesce(string_agg(
        encode(sha256(convert_to((${sourceFields})::text,'UTF8')),'hex'),'' ORDER BY c.id),''),'UTF8')),'hex') AS digest ${sources}`);
      return String(result.rows[0].digest);
    }
    const digest = await inventory();
    if (resume && digest !== resume.digest) return fail(409);
    const page =
      await ctx.query(sql`SELECT c.id,c.revision,c.accepted_quote_id,q.id AS quote_id,q.revision AS quote_revision,
    ${sourceFields}::text AS facts ${sources} AND c.id>${resume?.after ?? 0} ORDER BY c.id LIMIT ${size + 1}`);
    const batch = page.rows.slice(0, size);
    if (!batch.length) return { rows: [], next: null };
    const cases = batch.map((r) => ({
      id: Number(r.id),
      revision: Number(r.revision),
      acceptedQuote: r.accepted_quote_id ? Number(r.accepted_quote_id) : null,
      title: "",
    }));
    const evidence = await deliveryEvidence(p, ctx.req, cases);
    const rows: UpgradeRow[] = [];
    for (const [index, c] of cases.entries()) {
      const item = evidence.states[index];
      const source = evidence.sources.get(c.id);
      const record = batch[index];
      await signedOutflows(ctx, c.id);
      let reason: UpgradeRow["reason"] =
        item.state === "legacy-review"
          ? "legacy"
          : item.state === "unconfirmed"
            ? "not-confirmed"
            : "unverified";
      let effective: string | null = null;
      let termsDigest: string | null = null;
      if (source && !evidence.unverifiable.has(c.id) && item.state !== "needs-review") {
        try {
          const original = validateQuoteV3Stored(source.quote);
          effective = (await effectiveContract(ctx, original)).fingerprint;
          const signed = await allocationSource(ctx, c.id);
          termsDigest = signed?.digest ?? null;
          reason = signed ? null : "missing-terms";
        } catch (e) {
          if (!(e instanceof CrmError && [409, 503].includes(e.status))) throw e;
          reason = "unverified";
        }
      }
      const sourceDigest = createHmac("sha256", p.secret)
        .update(
          JSON.stringify([
            "finance-source-v1",
            record.facts,
            effective,
            termsDigest,
            item.state,
            source?.confirmationEventID,
            reason,
          ]),
        )
        .digest("hex");
      rows.push({
        caseID: c.id,
        caseRevision: c.revision,
        quoteID: record.quote_id == null ? null : Number(record.quote_id),
        quoteRevision: record.quote_revision == null ? null : Number(record.quote_revision),
        state: reason ? "review" : "signed",
        reason,
        sourceDigest,
      });
    }
    if (digest !== (await inventory())) return fail(409);
    const after = rows.at(-1)?.caseID ?? 0;
    const next =
      page.rows.length > size
        ? { after, through, digest, seal: seal(after, through, digest) }
        : null;
    const current = await grantAdministrator(ctx, user);
    if (
      current.id !== scope.id ||
      current.person !== scope.person ||
      current.team !== scope.team ||
      current.provider !== null
    )
      return fail(403);
    return { rows, next };
  });
}
