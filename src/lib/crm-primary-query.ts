import { CrmError } from "./crm.ts";
export function primaryQuery(url: string) {
  const params = new URL(url).searchParams;
  const action = params.get("action");
  if (action !== "primaryFollowup" && action !== "preflightFollowupImport")
    throw new CrmError("主跟进查询无效");
  const allowed = action === "primaryFollowup" ? ["action", "id"] : ["action", "page", "limit"];
  if (Array.from(params.keys()).some((k) => !allowed.includes(k) || params.getAll(k).length !== 1))
    throw new CrmError("主跟进查询无效");
  if (action === "preflightFollowupImport") {
    const page = Number(params.get("page") ?? 1),
      limit = Number(params.get("limit") ?? 20);
    if (
      !Number.isSafeInteger(page) ||
      page < 1 ||
      page > 100000 ||
      !Number.isSafeInteger(limit) ||
      limit < 1 ||
      limit > 50
    )
      throw new CrmError("预检分页无效");
    return { action, page, limit };
  }
  const id = params.get("id");
  if (!id || !/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id)))
    throw new CrmError("咨询编号无效");
  return { action, id: Number(id) };
}
