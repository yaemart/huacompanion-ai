import { useState } from "react";
import { amount, payeeName, proof, target, type DeskProps } from "./desk-client";
import { Evidence } from "./VerifyPayment";
const kinds = { reverse: "冲正", reassign: "错单更正", "amend-evidence": "更正凭证" };
type Payment = DeskProps["view"]["payments"][number];
function Apply({ p, submit }: { p: Payment; submit: DeskProps["submit"] }) {
  const [kind, set] = useState("reverse");
  return (
    <details>
      <summary>发起更正申请</summary>
      <form
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget);
          const change =
            kind === "reverse"
              ? { kind, currency: p.currency, amountMinor: Number(f.get("amount")) }
              : kind === "reassign"
                ? {
                    kind,
                    targetCaseID: Number(f.get("case")),
                    expectedTargetCaseRevision: Number(f.get("revision")),
                  }
                : { kind, replacement: proof(f, "new") };
          void submit({
            action: "request-correction",
            ...target(p),
            originalEventID: p.originalEventID,
            impactDigest: "0".repeat(64),
            reason: f.get("reason"),
            evidence: proof(f),
            change,
          });
        }}
      >
        <label>
          更正类型
          <select name="kind" value={kind} onChange={(e) => set(e.target.value)}>
            {Object.entries(kinds).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
        {kind === "reverse" ? (
          <label>
            冲正金额（最小单位）
            <input type="number" name="amount" min="1" max={p.principalMinor} required />
          </label>
        ) : kind === "reassign" ? (
          <>
            <label>
              目标服务单
              <input name="case" type="number" min="1" required />
            </label>
            <label>
              已核对的目标版本
              <input name="revision" type="number" min="1" required />
            </label>
          </>
        ) : (
          <Evidence provider={p.payee.kind === "provider"} prefix="new" />
        )}
        <Evidence provider={p.payee.kind === "provider"} />
        <label>
          更正原因
          <input name="reason" required maxLength={2000} />
        </label>
        <button>核对影响并提交独立复核</button>
      </form>
    </details>
  );
}
export function Corrections({ view, submit }: DeskProps) {
  return (
    <section id="desk-3">
      <h2>调账与更正</h2>
      <p>更正需另一名有权限的财务人员复核。冲正不触发实际退款。</p>
      {view.payments
        .filter((p) => p.canCorrect || p.review)
        .map((p) => {
          const r = p.review;
          return (
            <article key={p.objectID}>
              <h3>
                入款 #{p.objectID} · {payeeName(p.payee)} · {amount(p.principalMinor, p.currency)}
              </h3>
              {p.canCorrect && <Apply p={p} submit={submit} />}
              {r && (
                <>
                  <p>
                    {kinds[r.change.kind]} · {r.reason}
                  </p>
                  {r.change.kind === "reverse" && (
                    <p>冲正 {amount(r.change.amountMinor, r.change.currency)}</p>
                  )}
                  {r.change.kind === "reassign" && (
                    <p>
                      转至服务单 #{r.change.targetCaseID} · 第 {r.change.expectedTargetCaseRevision}{" "}
                      版
                    </p>
                  )}
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const f = new FormData(e.currentTarget);
                      void submit({
                        action: "review-correction",
                        ...r.target,
                        decision: f.get("decision"),
                        reason: f.get("reason"),
                      });
                    }}
                  >
                    <label>
                      决定
                      <select name="decision" required defaultValue="">
                        <option value="">请选择</option>
                        <option value="reject">拒绝</option>
                        {r.canApprove && <option value="approve">批准</option>}
                      </select>
                    </label>
                    <label>
                      复核意见
                      <input name="reason" required maxLength={2000} />
                    </label>
                    <button>提交复核</button>
                  </form>
                </>
              )}
            </article>
          );
        })}
    </section>
  );
}
