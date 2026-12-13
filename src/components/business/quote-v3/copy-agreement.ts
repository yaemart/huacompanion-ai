import type { QuoteV3Payment, QuoteV3Responsibilities } from "../../../lib/quote-v3-types.ts";

export const roleLabels = {
  execution: "执行方",
  undertaking: "承接方",
  contracting: "签约方",
  payee: "收款方",
  aftercare: "售后方",
  huaCommitment: "华伴承诺",
  beneficiary: "代收受益方",
} satisfies Record<keyof QuoteV3Responsibilities<unknown> | "beneficiary", string>;
export type Role = keyof typeof roleLabels;
export type Choice = { key: string; name: string; reference?: string };
export function sameChoice(a?: Choice, b?: Choice) {
  return a?.key === b?.key && a?.name === b?.name && a?.reference === b?.reference;
}
export type Directory = { company: string; collect: boolean; members: Choice[] };
export const paymentLabels = {
  "pay-hua": "支付给华伴",
  "pay-third-party": "支付给第三方",
  "hua-collects-for-third-party": "华伴代第三方收款",
} satisfies Record<QuoteV3Payment<unknown>["kind"], string>;
export type Method = keyof typeof paymentLabels | "";
export const manualParty = { key: "manual", name: "手填主体（待审核）" };
export const blankRole = { key: "", name: "", manual: "", duty: "", basis: "" };
export type Agreement = {
  roles: Partial<Record<Role, typeof blankRole & Choice>>;
  method: Method;
  limits: string;
  fee: string;
  deposit: string;
  reason: string;
  note: string;
};
export function emptyAgreement(): Agreement {
  return { roles: {}, method: "", limits: "", fee: "", deposit: "", reason: "", note: "" };
}
export function paymentChange(a: Agreement, method: Method): Agreement {
  const roles = { ...a.roles };
  delete roles.payee;
  delete roles.beneficiary;
  return { ...a, roles, method, reason: "", note: "" };
}
export function refreshedAgreement(
  a: Agreement,
  directory: Directory,
  executors?: Choice[],
): Agreement {
  let next =
    !directory.collect && a.method === "hua-collects-for-third-party" ? paymentChange(a, "") : a;
  const choices = [manualParty, { key: "company", name: directory.company }, ...directory.members];
  for (const role of Object.keys(next.roles) as Role[]) {
    const row = next.roles[role];
    if (!row) continue;
    const execution = role === "execution";
    const allowed = execution && executors ? executors : choices;
    const key = execution && !executors ? row.key.split("/")[1] : row.key;
    const match = allowed.find((c) => c.key === key && c.name === row.name);
    if (match && (!execution || !executors || sameChoice(match, row))) continue;
    const roles = { ...next.roles };
    delete roles[role];
    next = { ...next, roles };
    if (role === "huaCommitment") next.limits = "";
    if (role === "beneficiary") {
      next.reason = "";
      next.note = "";
    }
  }
  return next;
}
