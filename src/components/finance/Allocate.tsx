import { useState } from "react";
import { randomClientID } from "../../lib/client-id";
import { quoteTimeLabel } from "../../lib/quote-time";
import { nodes, purposes } from "./TermApproval";
import { amount, payeeName, target, type DeskProps } from "./desk-client";
import { Inspect } from "./VerifyPayment";
export function Allocate({ view, signal, submit }: DeskProps) {
  const [selected, setSelected] = useState<Record<number, number>>({});
  return (
    <section id="desk-1">
      <h2>资金分配 · {view.payments.length} 笔已核流水</h2>
      <p>冻结中的款项不重复补入，按可补额度分配。输入金额使用最小货币单位，例如 100 分为 1 元。</p>
      {view.payments.map((p) => {
        const rows = view.installments.filter(
          (i) =>
            i.target.currency === p.currency &&
            payeeName(i.target.payee) === payeeName(p.payee) &&
            BigInt(i.topUpMinor) > 0n,
        );
        const index = selected[p.objectID] ?? 0;
        const maximum = Math.min(Number(p.unallocatedMinor), Number(rows[index]?.topUpMinor ?? 0));
        return (
          <article key={p.objectID}>
            <h3>
              入款 #{p.objectID} · {payeeName(p.payee)} · {amount(p.principalMinor, p.currency)}
            </h3>
            <p>
              未分配 {amount(p.unallocatedMinor, p.currency)} {p.held && " · 暂停分配，待复核"}
            </p>
            {p.canInspect && <Inspect id={p.objectID} view={view} signal={signal} />}
            {p.canAllocate && view.terms && rows.length > 0 && (
              <form
                data-allocate=""
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  const i = rows[Number(f.get("part"))];
                  void submit({
                    action: "allocate",
                    ...target(p),
                    ...view.terms,
                    batchKey: randomClientID(),
                    entries: [
                      {
                        ...i.target,
                        sourceDetailID: randomClientID(),
                        amountMinor: Number(f.get("amount")),
                      },
                    ],
                  });
                }}
              >
                <label>
                  目标分期
                  <select
                    name="part"
                    value={index}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setSelected((prev) => ({ ...prev, [p.objectID]: n }));
                    }}
                  >
                    {rows.map(({ target: t, node, gapMinor, topUpMinor }, index) => (
                      <option key={t.installmentID} value={index}>
                        {purposes[t.purpose]} · {nodes[node]} · {t.lineId} / {t.installmentID} · 缺{" "}
                        {amount(gapMinor, p.currency)} · 可补 {amount(topUpMinor, p.currency)}
                        {t.beneficiary && " · 受益方 " + payeeName(t.beneficiary)}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  分配金额（最小单位）
                  <input key={index} name="amount" type="number" min="1" max={maximum} required />
                  本笔最多分配 {amount(maximum, p.currency)}
                </label>
                <button>确认分配</button>
              </form>
            )}
          </article>
        );
      })}
    </section>
  );
}
export function Transfers({ view, submit }: DeskProps) {
  return (
    <section id="desk-2">
      <h2>改约转用 · {view.moves.length}</h2>
      <p>只按付款人逐笔授权执行，不能修改转用金额或目标。</p>
      {view.moves.map((m) => (
        <article key={m.objectID}>
          <h3>
            授权 #{m.objectID} · 付款人 #{m.payerCustomerID}
          </h3>
          <p>
            付款条款第 {m.termsVersion} 版 · 截至 {quoteTimeLabel(m.expiresAt)}（北京时间）
          </p>
          {m.entries.map((i) => (
            <p key={i.allocationKey}>
              {payeeName(i.payee)} · {amount(i.amountMinor, i.currency)} · 原分配 {i.allocationKey}{" "}
              → {purposes[i.purpose]} · 分期 {i.installmentID}
            </p>
          ))}
          <button onClick={() => void submit({ action: "transfer", ...m })}>按授权转用</button>
        </article>
      ))}
    </section>
  );
}
