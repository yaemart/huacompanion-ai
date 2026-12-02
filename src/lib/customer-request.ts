import { CrmError } from "./crm.ts";
export function bindCustomerQuery(params: URLSearchParams, customerID: number) {
  const q = new URLSearchParams(params);
  if (q.has("expectedCustomerID")) {
    const values = q.getAll("expectedCustomerID"),
      raw = values[0];
    if (values.length !== 1 || !/^[1-9][0-9]*$/.test(raw) || Number(raw) > 2147483647)
      throw new CrmError("请求无效", 400);
    if (Number(raw) !== customerID) throw new CrmError("客户身份已变化", 403);
    q.delete("expectedCustomerID");
  }
  return q;
}
