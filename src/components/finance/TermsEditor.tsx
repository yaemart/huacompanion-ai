import { quoteTime, quoteLocalTime } from "../../lib/quote-time";
import { money } from "../business/quote-v3/copy-pricing";
import { installment, type Row, type Part } from "./draft";
import { nodes, purposes } from "./TermApproval";
export type TermsEditorProps = { draft: Row; onChange: (row: Row) => void; historical?: boolean };
export function TermsEditor({ draft: d, onChange, historical }: TermsEditorProps) {
  const edit = (patch: Partial<Row>) => onChange({ ...d, ...patch });
  const parts = d.installments;
  const part = (i: number, patch: Partial<Part>) =>
    edit({ installments: parts.map((p, n) => (n === i ? { ...p, ...patch } : p)) });
  const left = d.amountMinor - parts.reduce((a, b) => a + b.amountMinor, 0);
  const free = d.amountMinor === 0;
  return (
    <fieldset className="payment-editor">
      <legend>付款计划 · {money(d.amountMinor, d.currency)}</legend>
      <p>
        收款方 · {d.payee.kind === "company" ? "华伴" : "服务商 #" + d.payee.id}
        {d.beneficiary && "　受益服务商 #" + d.beneficiary.id}
      </p>
      {d.direction === "pay-hua" && !historical ? (
        <label>
          收款用途
          <select
            value={d.purpose}
            onChange={(e) =>
              edit({ purpose: e.target.value === "deposit" ? "deposit" : "service" })
            }
          >
            <option value="service">服务费</option>
            <option value="deposit">押金</option>
          </select>
        </label>
      ) : (
        <p>用途 · {purposes[d.purpose]}</p>
      )}
      {free ? (
        <p>零价项目，无需付款或设置分期。</p>
      ) : (
        <>
          <label>
            预付条件
            <select
              value={d.prepayment}
              onChange={(e) => {
                const waived = e.target.value === "waived";
                edit({
                  prepayment: waived ? "waived" : "required",
                  installments: parts.map((p) => installment(d.currency, p.amountMinor, waived)),
                });
              }}
            >
              <option value="required">需要预付</option>
              <option value="waived">免预付，完成后付款</option>
            </select>
          </label>
          {parts.map((p, i) => (
            <fieldset key={p.installmentID}>
              <legend>第 {i + 1} 期</legend>
              <label>
                金额（最小货币单位，100 表示 1.00）
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={p.amountMinor || ""}
                  onChange={(e) => part(i, { amountMinor: Number(e.target.value) })}
                />
              </label>
              <label>
                付款节点
                <select
                  value={p.node}
                  disabled={d.prepayment === "waived"}
                  onChange={(e) => {
                    const node = e.target.value as Part["node"];
                    part(i, {
                      node,
                      deadline: {
                        event: node === "completion" ? "completion-signed" : "terms-signed",
                        afterSeconds: 86400,
                      },
                    });
                  }}
                >
                  {Object.entries(nodes).map(([key, name]) => (
                    <option key={key} value={key}>
                      {name}
                    </option>
                  ))}
                </select>
              </label>
              {p.node !== "completion" && (
                <label>
                  期限依据
                  <select
                    value={"at" in p.deadline ? "fixed" : "relative"}
                    onChange={(e) =>
                      part(i, {
                        deadline:
                          e.target.value === "fixed"
                            ? { at: "" }
                            : { event: "terms-signed", afterSeconds: 86400 },
                      })
                    }
                  >
                    <option value="relative">条款签认后</option>
                    <option value="fixed">固定时间</option>
                  </select>
                </label>
              )}
              {"at" in p.deadline ? (
                <label>
                  截止时间（北京时间）
                  <input
                    type="datetime-local"
                    value={quoteLocalTime(p.deadline.at)}
                    onChange={(e) =>
                      part(i, {
                        deadline: {
                          at: e.target.value
                            ? new Date(quoteTime(e.target.value)).toISOString()
                            : "",
                        },
                      })
                    }
                  />
                </label>
              ) : (
                <label>
                  签认后时限（秒）
                  <input
                    type="number"
                    min="0"
                    value={p.deadline.afterSeconds}
                    onChange={(e) =>
                      part(i, {
                        deadline: {
                          event: p.node === "completion" ? "completion-signed" : "terms-signed",
                          afterSeconds: Number(e.target.value),
                        },
                      })
                    }
                  />
                </label>
              )}
              <button
                type="button"
                disabled={parts.length === 1}
                onClick={() => edit({ installments: parts.filter((v) => v !== p) })}
              >
                移除此期
              </button>
            </fieldset>
          ))}
          <p role="status">
            {left === 0
              ? "各期合计与本项相符"
              : (left > 0 ? "尚未分配 " : "分配超出 ") + money(Math.abs(left), d.currency)}
          </p>
          <button
            type="button"
            onClick={() =>
              edit({
                installments: [
                  ...parts,
                  installment(d.currency, Math.max(0, left), d.prepayment === "waived"),
                ],
              })
            }
          >
            新增一期
          </button>
        </>
      )}
      <label>
        退改条款版本
        <input
          type="number"
          min="1"
          value={d.refundTermsVersion || ""}
          onChange={(e) => edit({ refundTermsVersion: Number(e.target.value) })}
        />
      </label>
      <label>
        向客户公开的付款与退改说明
        <textarea
          required
          value={d.publicNote}
          onChange={(e) => edit({ publicNote: e.target.value })}
        />
      </label>
    </fieldset>
  );
}
