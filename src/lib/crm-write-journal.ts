import type { CrmWriteState } from "./crm-client";
export function restoreCrmJournal(saved: string): { operation: CrmWriteState; origin: string } {
  const record = JSON.parse(saved);
  if (
    !record ||
    typeof record !== "object" ||
    typeof record.payload !== "string" ||
    record.payload.length > 65536 ||
    typeof record.origin !== "string" ||
    !/^\/crm-center(?:\/followups\?kind=(?:client|inquiry)&id=[1-9]\d*)?$/.test(record.origin)
  )
    throw new Error("原操作记录不可读取，请先核对操作历史。");
  const input = JSON.parse(record.payload);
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
  return { operation: { payload: record.payload, unknown: true }, origin: record.origin };
}
