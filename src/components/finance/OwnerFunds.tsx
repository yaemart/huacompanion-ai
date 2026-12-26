import { OutflowDesk } from "./OutflowDesk";
import type { FormEvent } from "react";
import { quoteTime } from "../../lib/quote-time";
import type { StaffTerms } from "../../server/finance/staff-terms";
import { money } from "../business/quote-v3/copy-pricing";
import { nodes } from "./TermApproval";
import type { Submit } from "./StaffFunds";

export function OwnerFunds({
  actorID,
  caseID,
  finance,
  labels,
  submit,
}: {
  actorID: number;
  caseID: number;
  finance: StaffTerms;
  labels: Map<string, string>;
  submit: Submit;
}) {
  const { register, coverage } = finance;
  function record(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const values = new FormData(e.currentTarget);
    const get = (key: string) => String(values.get(key) ?? "").trim();
    const id = Number(get("payee"));
    if (!register.includes(id)) return;
    const occurredAt = quoteTime(get("when"));
    if (!Number.isFinite(occurredAt)) return;
    void submit({
      action: "register-payment",
      objectID: null,
      expectedRevision: 0,
      payee: id ? { kind: "provider", id } : { kind: "company" },
      amountMinor: Number(get("amount")),
      currency: finance.currency,
      occurredAt: new Date(occurredAt).toISOString(),
      channel: get("channel"),
      merchantAccountID: Number(get("account")),
      direction: "inbound",
      payerRef: get("payer"),
      reference: get("reference"),
      evidence: { source: get("source"), reference: get("evidence"), contentDigest: get("digest") },
    });
  }
  return (
    <>
      <OutflowDesk key={actorID + "." + caseID} actorID={actorID} caseID={caseID} />
      {coverage.length > 0 && (
        <section aria-label="履约付款条件">
          <h3>分项付款进度</h3>
          {coverage.map((p, i) => (
            <p key={p.installmentID}>
              {labels.get(p.lineId) ?? "费用 " + (i + 1)} · {nodes[p.node]} · 应付{" "}
              {money(Number(p.amountMinor), p.currency)} · 已覆盖{" "}
              {money(Number(p.coveredMinor), p.currency)} ·
              {p.reason === "review"
                ? " 暂停，待财务复核"
                : p.reason === "unpaid"
                  ? " 还差 " + money(Number(p.gapMinor), p.currency)
                  : " 本期金额已满足"}
              {p.reason === "unpaid" && p.node !== "completion" && (
                <strong>
                  {" · "}
                  {p.dueAtSchedule
                    ? p.node === "start"
                      ? "安排前已到期，开工前也须补齐"
                      : "安排和开工前均须补齐"
                    : "当前不影响安排，开工前须补齐"}
                </strong>
              )}
              {(p.pendingMinor !== "0" || p.retainedMinor !== "0") && (
                <strong>
                  {" "}
                  · 已保留 {money(Number(p.retainedMinor), p.currency)} · 待核对{" "}
                  {money(Number(p.pendingMinor), p.currency)}
                </strong>
              )}
            </p>
          ))}
          <p>安排和开工时仍须逐项核实最新条件。</p>
        </section>
      )}
      {register.length > 0 && (
        <details>
          <summary>登记待核入款</summary>
          <p>登记仅提交线索。须由另一名获授权的财务人员核实并分配，才可用于履约。</p>
          <form onSubmit={record} autoComplete="off">
            <label>
              收款方
              <select name="payee">
                {register.map((id) => (
                  <option key={id} value={id}>
                    {id ? "服务商 #" + id : "华伴"}
                  </option>
                ))}
              </select>
            </label>
            <label>
              入款金额（{finance.currency}，最小货币单位）
              <input name="amount" type="number" min="1" required />
            </label>
            <label>
              入款时间（北京）
              <input name="when" type="datetime-local" required />
            </label>
            <label>
              渠道代码
              <input name="channel" required />
            </label>
            <label>
              商户账户编号
              <input type="number" name="account" min="1" required />
            </label>
            <label>
              付款人引用
              <input name="payer" required />
            </label>
            <label>
              流水参考号
              <input name="reference" required />
            </label>
            <label>
              凭证来源
              <select name="source">
                <option value="bank">银行</option>
                <option value="channel">渠道</option>
                <option value="provider">服务商</option>
              </select>
            </label>
            <label>
              已入库凭证引用
              <input name="evidence" required />
            </label>
            <label>
              凭证摘要
              <input name="digest" pattern="[a-f0-9]{64}" required />
            </label>
            <button type="submit">提交待核入款</button>
          </form>
        </details>
      )}
    </>
  );
}
