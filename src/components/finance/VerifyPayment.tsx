import { useState } from "react";
import { quoteTimeLabel } from "../../lib/quote-time";
import { api, amount, payeeName, proof, read, target, type DeskProps } from "./desk-client";

export function Evidence({ provider, prefix = "" }: { provider: boolean; prefix?: string }) {
  return (
    <>
      <input type="hidden" name={prefix + "source"} value={provider ? "provider" : "bank"} />
      <label>
        {prefix ? "替换凭证" : "核对凭证"}引用
        <input required name={prefix + "reference"} placeholder="已入库的凭证编号" />
      </label>
      <label>
        凭证摘要
        <input
          name={prefix + "contentDigest"}
          required
          pattern="[a-f0-9]{64}"
          placeholder="64 位小写十六进制"
        />
      </label>
    </>
  );
}
export function Inspect({ id, view, signal }: { id: number } & Pick<DeskProps, "view" | "signal">) {
  const [value, set] = useState("");
  return value ? (
    <p>
      {value}{" "}
      <button type="button" onClick={() => set("")}>
        收起
      </button>
    </p>
  ) : (
    <button
      type="button"
      onClick={async () => {
        try {
          const r = await read(api + "?caseID=" + view.caseID, view.actorID, signal, {
            "X-Finance-Evidence-Payment": String(id),
          });
          if (!signal.aborted && r.evidence.paymentID === id)
            set("凭证引用 " + r.evidence.reference);
        } catch {
          if (!signal.aborted) set("凭证不可用，请复核权限。");
        }
      }}
    >
      查看此笔凭证（留痕）
    </button>
  );
}
export function VerifyPayment({ view, signal, submit }: DeskProps) {
  return (
    <section id="desk-0">
      <h2>待核入款 · {view.pending.length}</h2>
      <p>按收款主体、币种、金额、时间及渠道账户核对入账凭证。核实后仍须分配到分期。</p>
      {view.pending.map((p) => {
        const ref = { ...target(p), paymentDigest: p.paymentDigest };
        return (
          <article key={p.objectID}>
            <h3>
              登记 #{p.objectID} · {payeeName(p.payee)} · {amount(p.amountMinor, p.currency)}
            </h3>
            <p>
              {quoteTimeLabel(p.occurredAt)}（北京时间） · {p.channel} · 账户 #{p.merchantAccountID}
            </p>
            {p.canInspect && <Inspect id={p.objectID} view={view} signal={signal} />}
            <form
              autoComplete="off"
              data-verify=""
              onSubmit={(e) => {
                e.preventDefault();
                void submit({
                  ...ref,
                  action: "verify-payment",
                  evidence: proof(new FormData(e.currentTarget)),
                });
              }}
            >
              <Evidence provider={p.payee.kind === "provider"} />
              <button>核实到账</button>
            </form>
            <details>
              <summary>拒绝本笔登记</summary>
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  void submit({
                    ...ref,
                    action: "reject-payment",
                    reason: new FormData(e.currentTarget).get("reason"),
                  });
                }}
              >
                <label>
                  拒绝原因
                  <input required name="reason" maxLength={2000} />
                </label>
                <button>确认拒绝</button>
              </form>
            </details>
          </article>
        );
      })}
    </section>
  );
}
