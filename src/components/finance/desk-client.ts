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
