import type { CrmWriteState } from "./crm-client";
export function crmJournalOrigin(origin: string): string {
  if (!origin.startsWith("/") || origin.startsWith("//")) throw new Error("原操作页面无效");
  const url = new URL(origin, "http://crm.invalid");
  if (url.origin !== "http://crm.invalid" || url.hash) throw new Error("原操作页面无效");
  if (url.pathname === "/crm-center") return "/crm-center";
  if (url.pathname !== "/crm-center/followups") throw new Error("原操作页面无效");
  const keys = new Set<string>();
  for (const [key] of url.searchParams) {
    if (keys.has(key) || !["kind", "id"].includes(key)) throw new Error("原操作页面无效");
    keys.add(key);
  }
  const kind = url.searchParams.get("kind"),
    id = url.searchParams.get("id");
  if (
    !["client", "inquiry"].includes(kind ?? "") ||
    !id ||
    !/^[1-9]\d*$/.test(id) ||
    !Number.isSafeInteger(Number(id))
  )
    throw new Error("原操作页面无效");
  return `/crm-center/followups?kind=${kind}&id=${id}`;
}
export function restoreCrmJournal(saved: string): { operation: CrmWriteState; origin: string } {
  const record = JSON.parse(saved);
  if (
    !record ||
    typeof record !== "object" ||
    typeof record.payload !== "string" ||
    record.payload.length > 65536 ||
    typeof record.origin !== "string"
  )
    throw new Error("原操作记录不可读取，请先核对操作历史。");
  const origin = crmJournalOrigin(record.origin),
    input = JSON.parse(record.payload);
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input) ||
    typeof input.action !== "string" ||
    typeof input.operationKey !== "string" ||
    !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
      input.operationKey,
    )
  )
    throw new Error("原操作记录不可读取，请先核对操作历史。");
  return { operation: { payload: record.payload, unknown: true }, origin };
}
