import { useRef, useState } from "react";
import type { StaffFundsView } from "../../server/finance/read";
import type { Day } from "../../server/finance/daily-report";
import { quoteTimeLabel } from "../../lib/quote-time";
import { api, amount, payeeName, read, type DeskProps } from "./desk-client";

const issues: Record<string, string> = {
  "invalid-reference": "无效流水号",
  unverified: "未核实",
  "missing-evidence": "缺少对账凭证",
  duplicate: "重复流水",
  unknown: "渠道状态不明",
  mismatch: "记录不符",
  "correction-pending": "待更正",
  unallocated: "尚未分配",
  unmatched: "无匹配入款",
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
              {r.paymentID ? "入款 #" + r.paymentID : "渠道记录 " + r.sourceKey} · 账本{" "}
              {amount(r.amountMinor, report.scope.currency)}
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
