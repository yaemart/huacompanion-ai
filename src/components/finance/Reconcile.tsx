import { useRef, useState } from "react";
import type { StaffFundsView } from "../../server/finance/read";
import type { Day } from "../../server/finance/daily-report";
import { quoteTimeLabel } from "../../lib/quote-time";
import { api, amount, movementLabel, payeeName, read, type DeskProps } from "./desk-client";

const payableStatuses: Record<string, string> = {
  draft: "草稿",
  approved: "未到期",
  due: "到期",
  settled: "已结清",
  "partially-settled": "部分结算",
};
const issues: Record<string, string> = {
  "invalid-reference": "无效流水号",
  unverified: "未核实",
  "missing-evidence": "缺少对账凭证",
  duplicate: "重复流水",
  unknown: "渠道状态不明",
  mismatch: "记录不符",
  "correction-pending": "待更正",
  unallocated: "尚未分配",
  unmatched: "无匹配流水",
  "outflow-pending": "出款待核",
};
type Report = { scope: Day; day: NonNullable<StaffFundsView["day"]> };
export function Reconcile({ view, signal, submit }: DeskProps) {
  const [report, set] = useState<Report>();
  const [error, notify] = useState("");
  const latest = useRef(0);
  if (!view.reconcile.length) return null;
  return (
    <section id="desk-4">
      <h2>每日对账</h2>
      <p>按北京时间核对单一收款方、币种和渠道账户。日结保留差异，复核后可追加新版。</p>
      <form
        onChange={() => {
          latest.current++;
          set(undefined);
          notify("");
        }}
        onSubmit={async (e) => {
          e.preventDefault();
          const seq = ++latest.current;
          set(undefined);
          notify("正在读取…");
          const f = new FormData(e.currentTarget);
          const id = Number(f.get("payee"));
          const scope: Day = {
            payee: id ? { kind: "provider", id } : { kind: "company" },
            channel: String(f.get("channel")),
            merchantAccountID: Number(f.get("account")),
            businessDate: String(f.get("date")),
            currency: f.get("currency") as Day["currency"],
          };
          const params = new URLSearchParams({
            caseID: String(view.caseID),
            channel: scope.channel,
            merchantAccountID: String(scope.merchantAccountID),
            businessDate: scope.businessDate,
            currency: scope.currency,
            payee: scope.payee.kind,
          });
          if (id) params.set("providerID", String(id));
          try {
            const r: StaffFundsView = await read(api + "?" + params, view.actorID, signal);
            if (!r.day) throw Error();
            if (!signal.aborted && seq === latest.current) {
              set({ scope, day: r.day });
              notify("");
            }
          } catch {
            if (!signal.aborted && seq === latest.current) notify("无可核对的对账单或授权已变化。");
          }
        }}
      >
        <label>
          收款方
          <select name="payee">
            {view.reconcile.map((id) => (
              <option key={id} value={id}>
                {id ? "服务商 #" + id : "华伴"}
              </option>
            ))}
          </select>
        </label>
        <label>
          渠道
          <input name="channel" defaultValue="fixture-bank" required />
        </label>
        <label>
          账户编号
          <input name="account" type="number" min="1" required />
        </label>
        <label>
          币种
          <select name="currency">
            {["CNY", "USD", "EUR", "GBP", "AED"].map((c) => (
              <option key={c}>{c}</option>
            ))}
          </select>
        </label>
        <label>
          业务日期
          <input type="date" name="date" required />
        </label>
        <button>查询差异</button>
      </form>
      {error && <p role="status">{error}</p>}
      {report && (
        <article>
          <h3>
            {payeeName(report.scope.payee)} · {report.scope.businessDate} · 对账单 #
            {report.day.statementID}
          </h3>
          {report.day.previous && (
            <p>
              上次日结第 {report.day.previous.revision} 版 · 复核人 #
              {report.day.previous.reviewerID} · 复核期限{" "}
              {quoteTimeLabel(report.day.previous.dueAt)}
            </p>
          )}
          {report.day.rows.map((r) => (
            <p key={r.sourceKey}>
              {movementLabel(r)} · 账本 {amount(r.amountMinor, report.scope.currency)}
              {" · "}渠道{" "}
              {r.statementMinor === null ? "缺失" : amount(r.statementMinor, report.scope.currency)}{" "}
              · {r.issues.map((k) => issues[k] ?? "待复核").join("、") || "一致"}
              {r.unallocatedMinor !== null &&
                " · 未分配 " + amount(r.unallocatedMinor, report.scope.currency)}
              {r.hold && " · 暂停办理"}
              <br />
              发生于 {quoteTimeLabel(r.occurredUTC)}（北京时间，来源时区 {r.originalOffset}） ·
              入账日 {r.bookingDay ?? "未入账"}
            </p>
          ))}
          <p>
            截至事件 #{report.day.cutoffEventID} · 当日核实出款{" "}
            {amount(report.day.outflow.paidMinor, report.scope.currency)} · 冲正及返还入款{" "}
            {amount(report.day.outflow.returnedMinor, report.scope.currency)}
          </p>
          {(report.day.outflow.pending.length > 0 || report.day.outflow.payables.length > 0) && (
            <details open>
              <summary>该主体本单的当前出款及应付（不计入当日流水）</summary>
              {report.day.outflow.pending.map((item) => (
                <p key={item.eventID}>
                  {item.kind === "refund" ? "退款" : "结算"} #{item.eventID} ·{" "}
                  {item.status === "unknown" ? "结果未知" : "处理中"} ·{" "}
                  {amount(item.amountMinor, item.currency)}
                </p>
              ))}
              {report.day.outflow.payables.map((item) => (
                <p key={item.payableID}>
                  {item.kind === "commission"
                    ? "佣金"
                    : item.kind === "remittance"
                      ? "代收划付"
                      : "供应款"}{" "}
                  #{item.payableID} · {payableStatuses[item.status] ?? "待复核"} · 到期{" "}
                  {quoteTimeLabel(item.dueAt)} · 原额{" "}
                  {amount(item.amountMinor, report.scope.currency)} · 调整后{" "}
                  {amount(item.netMinor, report.scope.currency)} · 已付{" "}
                  {amount(item.settledMinor, report.scope.currency)} · 占额{" "}
                  {amount(item.heldMinor, report.scope.currency)} · 争议冻结{" "}
                  {amount(item.disputedMinor, report.scope.currency)} · 待追回{" "}
                  {amount(item.recoveryMinor, report.scope.currency)}
                  {item.refundPending && " · 退款待核"}
                </p>
              ))}
            </details>
          )}
          {report.day.due.length > 0 && (
            <details>
              <summary>该收款方在本单的分期缺口（不计入当日流水差异）</summary>
              {report.day.due.map((d) => (
                <p key={d.installmentID}>
                  分期 {d.installmentID} · 缺 {amount(d.gapMinor, report.scope.currency)}
                  {d.dueAtSchedule && " · 安排前须补齐"}
                </p>
              ))}
            </details>
          )}
          <button
            onClick={() =>
              void submit({
                action: "reconcile",
                objectID: null,
                expectedRevision: 0,
                ...report.scope,
                sourceDigest: report.day.sourceDigest,
                cutoffEventID: report.day.cutoffEventID,
              })
            }
          >
            确认本版日结并记录差异
          </button>
        </article>
      )}
    </section>
  );
}
