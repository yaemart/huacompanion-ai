import { createHash } from "node:crypto";
import { digestTerms } from "../../lib/finance/digest";
import { parseTerms, type DraftPlan, type Terms } from "../../lib/finance/terms";
import type { QuoteV3PrivateBundle } from "../../lib/quote-v3-types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { allocationSource } from "./allocation-source";
import { fail } from "./receipts";
import { requiresTerms } from "./terms-scope";

type Line = Terms["lines"][number];
type Change = {
  original: { lineId: string } | null;
  action: string;
  retainedMinor: number;
  done?: number;
};
export type AmendmentPlan = {
  termsID: number;
  version: number;
  plan: Terms;
  digest: string;
  jointDigest: string;
  previousDigest: string;
  affected: string[];
  priorPayees: Line["payee"][];
};

// Retained consideration follows the signed installment order. No cash is reassigned.
function retain(line: Line, amountMinor: number): Line {
  let left = amountMinor;
  const installments = line.installments.flatMap((part) => {
    const amountMinor = Math.min(left, part.amountMinor);
    left -= amountMinor;
    return amountMinor ? [{ ...part, amountMinor }] : [];
  });
  if (left !== 0) return fail(409);
  return {
    ...line,
    amountMinor,
    installments,
    prepayment: !amountMinor
      ? "zero-price"
      : installments.some((i) => i.node !== "completion")
        ? "required"
        : "waived",
  };
}

export async function amendmentPlan(
  ctx: DeliveryContext,
  caseID: number,
  previous: string,
  fingerprint: string,
  totalMinor: number,
  changes: Change[],
  bundle: QuoteV3PrivateBundle | null,
  keys: string[],
  input?: DraftPlan,
): Promise<AmendmentPlan | undefined> {
  if (!(await requiresTerms(ctx.p, ctx.req, caseID))) {
    if (input) return fail(409);
    return;
  }
  const source = await allocationSource(ctx, caseID);
  if (
    !source ||
    !input ||
    source.plan.effectiveFingerprint !== previous ||
    source.version !== input.previousVersion ||
    input.lines.length !== keys.length
  )
    return fail(409);
  const affected: string[] = [];
  const lines: Line[] = [];
  for (const line of source.plan.lines) {
    const change = changes.find((c) => c.original?.lineId === line.lineId);
    if (!change || change.action === "keep") {
      lines.push(line);
      continue;
    }
    affected.push(line.lineId);
    if (change.done) lines.push(retain(line, change.retainedMinor));
  }
  const used = new Set(
    source.versions.flatMap((v) =>
      v.plan.lines.flatMap((l) => l.installments.map((i) => i.installmentID)),
    ),
  );
  const version = source.version + 1;
  for (const [i, line] of (bundle?.quote.lines ?? []).entries()) {
    const ref = bundle!.lines[i].reference;
    const payee = ref.responsibilitySources.payee;
    const beneficiary = ref.collectionBeneficiary;
    const { clientLineKey, ...row } = input.lines[i];
    if (
      clientLineKey !== keys[i] ||
      row.amountMinor !== line.quantity * line.unitMinor ||
      row.direction !== line.paymentArrangement.kind ||
      row.payee.kind !== payee.kind ||
      (row.payee.kind === "provider" && (!("id" in payee) || row.payee.id !== payee.id)) ||
      (row.beneficiary?.id ?? null) !==
        (beneficiary && "id" in beneficiary ? beneficiary.id : null) ||
      row.installments.some((part) => used.has(part.installmentID))
    )
      return fail(409);
    lines.push({ ...row, lineId: line.lineId, sourceVersion: version });
  }
  let plan: Terms;
  try {
    plan = parseTerms({ ...source.plan, lines, effectiveFingerprint: fingerprint, totalMinor });
  } catch {
    return fail(409);
  }
  const digest = digestTerms(plan);
  const jointDigest = createHash("sha256")
    .update(
      JSON.stringify([
        "finance-amendment-v1",
        source.termsID,
        version,
        previous,
        source.digest,
        fingerprint,
        digest,
        affected,
      ]),
    )
    .digest("hex");
  return {
    termsID: source.termsID,
    version,
    plan,
    digest,
    jointDigest,
    previousDigest: source.digest,
    priorPayees: source.plan.lines.map((l) => l.payee),
    affected,
  };
}
