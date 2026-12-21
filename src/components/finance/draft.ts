import { randomClientID } from "../../lib/client-id.ts";
import { parseDraftPlan, validateDraftPayments, type DraftPlan } from "../../lib/finance/terms.ts";
export type Row = DraftPlan["lines"][number];
export type Basis = Pick<
  Row,
  "clientLineKey" | "currency" | "amountMinor" | "direction" | "payee" | "beneficiary"
>;
export type Part = Row["installments"][number];
export function installment(currency: Row["currency"], amountMinor: number, waived = false): Part {
  return {
    installmentID: randomClientID(),
    currency,
    amountMinor,
    node: waived ? "completion" : "start",
    deadline: { event: waived ? "completion-signed" : "terms-signed", afterSeconds: 86400 },
  };
}
export function makeRow(b: Basis): Row {
  return {
    ...b,
    purpose:
      b.direction === "pay-third-party" ? "direct" : b.beneficiary ? "collection" : "service",
    publicNote: "",
    refundTermsVersion: 1,
    prepayment: b.amountMinor ? "required" : "zero-price",
    installments: b.amountMinor ? [installment(b.currency, b.amountMinor)] : [],
  };
}
export function aligned(a: Basis, b: Basis) {
  return (
    a.clientLineKey === b.clientLineKey &&
    a.amountMinor === b.amountMinor &&
    a.currency === b.currency &&
    a.direction === b.direction &&
    a.payee.kind === b.payee.kind &&
    (a.payee.kind !== "provider" || (b.payee.kind === "provider" && a.payee.id === b.payee.id)) &&
    a.beneficiary?.id === b.beneficiary?.id
  );
}
export function checkedDraft(previousVersion: number, fees: Basis[], rows: (Row | undefined)[]) {
  if (
    !fees.length ||
    fees.length > 30 ||
    fees.length !== rows.length ||
    fees.some((b, i) => !rows[i] || !aligned(b, rows[i]))
  )
    throw Error("请逐行确认改价后的付款计划和收款主体。");
  const draft = parseDraftPlan({ previousVersion, lines: rows });
  validateDraftPayments(draft);
  return draft;
}

export function paymentBasis(
  key: string,
  currency: Row["currency"],
  amountMinor: number,
  a: {
    method: Row["direction"] | "";
    roles: { payee?: { key: string }; beneficiary?: { key: string } };
  },
): Basis | undefined {
  const provider = (s?: string) => s?.match(/^provider:([1-9]\d*)$/)?.[1];
  const direction = a.method;
  const pay = a.roles.payee?.key;
  const recipient = provider(a.roles.beneficiary?.key);
  if (
    !direction ||
    (direction === "pay-third-party" ? !provider(pay) : pay !== "company") ||
    (direction === "hua-collects-for-third-party" && !recipient)
  )
    return;
  return {
    clientLineKey: key,
    currency,
    amountMinor,
    direction,
    payee:
      pay === "company" ? { kind: "company" } : { kind: "provider", id: Number(provider(pay)) },
    beneficiary:
      direction === "hua-collects-for-third-party"
        ? { kind: "provider", id: Number(recipient) }
        : null,
  };
}
