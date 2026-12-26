import type { DeskView } from "../../server/finance/desk";
export const api = "/api/business/finance";
export type Intent = { action: string; [key: string]: unknown };
export type DeskProps = {
  view: DeskView;
  submit: (intent: Intent) => Promise<void>;
  signal: AbortSignal;
};
export function post(body: unknown): RequestInit {
  return {
    method: "POST",
    cache: "no-store",
    redirect: "error",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  };
}
export async function read(
  url: string,
  actorID: number,
  signal: AbortSignal,
  headers: Record<string, string> = {},
) {
  const r = await fetch(url, {
    cache: "no-store",
    redirect: "error",
    signal,
    headers: { ...headers, "X-Finance-Actor": String(actorID) },
  });
  if (!r.ok) throw Error();
  return r.json();
}
export const payeeName = (p: { kind: "provider"; id: number } | { kind: "company" }) =>
  p.kind === "company" ? "华伴" : "服务商 #" + p.id;
export function amount(v: string | number, currency: string) {
  const n = BigInt(v);
  return (
    currency +
    " " +
    (n / 100n).toLocaleString("zh-CN") +
    "." +
    (n % 100n).toString().padStart(2, "0")
  );
}
export const target = (p: { objectID: number; expectedRevision: number }) => ({
  objectID: p.objectID,
  expectedRevision: p.expectedRevision,
});
export function proof(form: FormData, prefix = "") {
  return {
    source: form.get(prefix + "source"),
    reference: form.get(prefix + "reference"),
    contentDigest: form.get(prefix + "contentDigest"),
  };
}

export function rejectedWrite(status: number, result: unknown) {
  return (
    [400, 401, 403, 404, 409, 413, 503].includes(status) &&
    typeof result === "object" &&
    result !== null &&
    Object.keys(result).length === 1 &&
    "error" in result &&
    result.error === "资金请求未完成"
  );
}

const movementNames: Record<string, string> = {
  refund: "退款出款",
  settlement: "结算出款",
  "refund-reversal": "退款冲正入款",
  "remittance-return": "代收返还入款",
};
export function movementLabel(r: import("../../server/finance/daily-report").Match) {
  const direction = r.direction === "outbound" ? "出款" : "入款";
  if (r.eventID) {
    const label = movementNames[r.kind ?? ""] ?? direction;
    return label + " #" + r.eventID + (r.paymentID ? " · 原付款 #" + r.paymentID : "");
  }
  return r.paymentID ? direction + " #" + r.paymentID : direction + "渠道记录 " + r.sourceKey;
}
