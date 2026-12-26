import { workActions } from "../../lib/finance/work-actions";
import { useState, type FormEvent } from "react";
import type { StaffTerms } from "../../server/finance/staff-terms";
import { quoteTime, quoteTimeLabel } from "../../lib/quote-time";
import type { Submit } from "./StaffFunds";
const staffActions = {
  "register-payment": "登记待核入款",
  "approve-terms": "独立审批付款条款",
  "verify-payment": "核实入款",
  "read-evidence": "查阅凭证",
  allocate: "分配入款",
  "request-correction": "申请更正",
  "review-correction": "审核更正",
  transfer: "转用资金",
  reconcile: "每日对账",
  ...workActions,
};
const customerActions = {
  "view-funds": "查看资金进度",
  "submit-payment-evidence": "提交付款线索",
  "authorize-transfer": "同意资金转用",
  "request-refund": "申请退款",
  "agree-refund": "同意退款方案",
};
const titles: Record<string, string> = { ...staffActions, ...customerActions };
type Scope = NonNullable<StaffTerms["administration"]>;
export type GrantProps = { scope: Scope; teamID: number; caseID: number; submit: Submit };
export function GrantDesk({ scope, teamID, caseID, submit }: GrantProps) {
  const [mode, setMode] = useState("staff");
  const [error, setError] = useState("");
  const isStaff = mode === "staff";
  const people = scope.staff.filter((s) => s.active);
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const field = (k: string) => String(data.get(k) ?? "").trim();
    setError("");
    if (mode === "bind") {
      void submit({
        action: "bind-person",
        targetStaffID: Number(field("account")),
        personID: field("person"),
        rosterRef: field("roster"),
        grantRevision: 0,
      });
      return;
    }
    const start = quoteTime(field("from"));
    const end = quoteTime(field("to"));
    if (!(start < end && end > Date.now()))
      return setError("请核对起止时间，授权结束时间须晚于现在。");
    const period = {
      startsAt: new Date(start).toISOString(),
      expiresAt: new Date(end).toISOString(),
      capability: field("capability"),
    };
    const id = Number(field("target"));
    if (isStaff) {
      const person = people.find((s) => s.id === id);
      if (person)
        void submit({
          ...period,
          action: "grant-staff",
          targetStaffID: id,
          personID: person.personID,
          grantRevision: person.revision,
          teamID,
          scopeCaseID: caseID,
          payee:
            scope.provider === null
              ? { kind: "company" }
              : { kind: "provider", id: scope.provider },
        });
    } else {
      const customer = scope.customers.find((s) => s.id === id);
      if (customer)
        void submit({
          ...period,
          action: "grant-customer",
          targetCustomerID: id,
          grantRevision: customer.revision,
        });
    }
  }
  function revoke(e: FormEvent<HTMLFormElement>, g: Scope["current"][number]) {
    e.preventDefault();
    const reason = String(new FormData(e.currentTarget).get("reason") ?? "").trim();
    if (!reason) return setError("请填写撤销原因。");
    const fields = { grantID: g.id, reason };
    if (g.staff) {
      const staff = scope.staff.find((s) => s.id === g.target);
      if (staff)
        void submit({
          ...fields,
          action: "revoke-staff",
          targetStaffID: staff.id,
          grantRevision: staff.revision,
          personID: staff.personID,
        });
    } else {
      const customer = scope.customers.find((s) => s.id === g.target);
      if (customer)
        void submit({
          ...fields,
          action: "revoke-customer",
          targetCustomerID: g.target,
          grantRevision: customer.revision,
        });
    }
  }
  return (
    <details>
      <summary>人员绑定与授权管理 · 服务单 #{caseID}</summary>
      <p>
        收款范围 · {scope.provider === null ? "华伴" : "服务商 #" + scope.provider}
        。人员绑定关联员工账号，资金授权仅适用于本单。
      </p>
      <label>
        办理事项
        <select
          value={mode}
          onChange={(e) => {
            setMode(e.target.value);
            setError("");
          }}
        >
          <option value="staff">员工授权</option>
          {scope.provider === null && <option value="customer">客户授权</option>}
          <option value="bind">绑定已核验人员</option>
        </select>
      </label>
      <form key={mode} onSubmit={send}>
        {mode === "bind" ? (
          <>
            <label>
              员工编号
              <input required name="account" type="number" min="1" />
            </label>
            <label>
              人员标识
              <input name="person" required autoComplete="off" />
            </label>
            <label>
              已核验名册引用
              <input name="roster" autoComplete="off" required />
            </label>
          </>
        ) : (
          <>
            <label>
              授权对象
              <select name="target" required defaultValue="">
                <option value="">请选择</option>
                {isStaff
                  ? people.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.name} #{s.id}
                      </option>
                    ))
                  : scope.customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        已获查看权的客户 #{c.id}
                      </option>
                    ))}
              </select>
            </label>
            <label>
              单项权限
              <select name="capability">
                {Object.entries(isStaff ? staffActions : customerActions).map(([k, v]) => (
                  <option key={k} value={k}>
                    {v}
                  </option>
                ))}
              </select>
            </label>
            <label>
              生效时间（北京）
              <input required name="from" type="datetime-local" />
            </label>
            <label>
              失效时间（北京）
              <input name="to" required type="datetime-local" />
            </label>
          </>
        )}
        <button type="submit">{mode === "bind" ? "核对并绑定人员" : "确认授权"}</button>
      </form>
      {error && <p role="alert">{error}</p>}
      <h4>可撤销授权</h4>
      {!scope.current.length && <p>暂无可撤销的授权。</p>}
      {scope.current.map((g) => (
        <form key={g.id} onSubmit={(e) => revoke(e, g)}>
          <p>
            {g.staff ? "员工" : "客户"} #{g.target} · {titles[g.capability]} · 至{" "}
            {quoteTimeLabel(g.expiresAt)}
          </p>
          <label>
            撤销原因
            <input name="reason" required />
          </label>
          <button type="submit">撤销这项授权</button>
        </form>
      ))}
    </details>
  );
}
