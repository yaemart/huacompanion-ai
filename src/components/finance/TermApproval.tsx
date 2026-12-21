import { quoteTimeLabel } from "../../lib/quote-time";
import { money } from "../business/quote-v3/copy-pricing";
import type { StaffTerms } from "../../server/finance/staff-terms";
import type { Submit } from "./StaffFunds";
export const nodes = { schedule: "安排前", start: "开工前", completion: "完成签认后" };
export const purposes = {
  service: "服务费",
  deposit: "押金",
  collection: "代收款",
  direct: "直接支付第三方",
};
export type ApprovalProps = {
  review: NonNullable<StaffTerms["review"]>;
  submit: Submit;
  labels: Map<string, string>;
};
export function TermApproval({ review: r, submit, labels }: ApprovalProps) {
  return (
    <section aria-label="付款条款复核">
      <h3>
        {r.amendment ? "改约" : r.supplement ? "存量补签" : "付款计划"} · 第 {r.version} 版
      </h3>
      <p>
        报价审核 · {r.commercial ? "已通过" : "未通过或待审核"} · 付款审核 ·{" "}
        <strong data-payment-approved={r.approved ? "true" : undefined}>
          {r.approved ? "已通过" : "尚无有效批准"}
        </strong>
      </p>
      {r.signedAt ? (
        <p>已于 {quoteTimeLabel(r.signedAt)}（北京时间）签认，按本版履约。</p>
      ) : (
        <p>有效期至 {quoteTimeLabel(r.expiresAt)}（北京时间）</p>
      )}
      {r.amendment && !r.signedAt && (
        <p>原有 {r.pending} 项受变更影响，余款待核对，未经授权不可转用。</p>
      )}
      <ol>
        {r.lines.map((l, i) => (
          <li key={l.lineId}>
            <strong>
              {l.change === "new"
                ? "新增 · "
                : l.change === "retained"
                  ? "保留已做部分 · "
                  : l.change === "unchanged"
                    ? "原项保留 · "
                    : ""}
              {labels.get(l.lineId) ?? "费用 " + (i + 1)} · {money(l.amountMinor, l.currency)}
            </strong>
            <p>
              {purposes[l.purpose]} · 收款方{" "}
              {l.payee.kind === "company" ? "华伴" : "服务商 #" + l.payee.id}
              {l.beneficiary && " · 受益服务商 #" + l.beneficiary.id} ·{" "}
              {{ required: "需预付", waived: "免预付", "zero-price": "零价" }[l.prepayment]}
            </p>
            {l.installments.map((p) => (
              <p key={p.installmentID}>
                {nodes[p.node]} · {money(p.amountMinor, p.currency)} ·{" "}
                {"at" in p.deadline
                  ? quoteTimeLabel(p.deadline.at) + "（北京时间）"
                  : (p.deadline.event === "terms-signed" ? "条款签认" : "完成签认") +
                    "后 " +
                    p.deadline.afterSeconds +
                    " 秒内"}
              </p>
            ))}
            <p>
              退改条款第 {l.refundTermsVersion} 版 · {l.publicNote}
            </p>
          </li>
        ))}
      </ol>
      {r.canApprove && r.target && (
        <button
          type="button"
          data-finance-approve=""
          onClick={() => void submit({ action: "approve-terms", ...r.target })}
        >
          已逐项核对，独立批准付款条款
        </button>
      )}
      {!r.canApprove && !r.approved && <p>须由具备授权的独立财务主管完成付款审批，再发出本版。</p>}
    </section>
  );
}
