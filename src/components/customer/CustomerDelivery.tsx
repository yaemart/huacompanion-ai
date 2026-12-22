import { useEffect, useEffectEvent } from "react";
import { useFunds, PaymentLines } from "./CustomerFunds";
import { DeliveryPanel, Schedule, statusText, Stage } from "../delivery/DeliveryPanel";
import { useDelivery, type CustomerView } from "../delivery/useDelivery";
import { publicLine } from "./quote-v3/Read";

type Agreement = CustomerView["agreement"];
const money = (minor: number, currency: string) => (minor / 100).toFixed(2) + " " + currency;
function Terms({
  value: v,
  zh,
}: {
  value: Omit<Agreement, "totalMinor" | "retained">;
  zh: boolean;
}) {
  return (
    <>
      <h4>{v.title}</h4>
      <p>{v.scope}</p>
      <p>
        {zh ? "包含" : "Included"} · {v.included}
      </p>
      <p>
        {zh ? "不含" : "Excluded"} · {v.excluded}
      </p>
      <p>
        {zh ? "变更及取消" : "Changes and cancellation"} · {v.terms}
      </p>
    </>
  );
}
function Retained({ rows, zh }: { rows: Agreement["retained"]; zh: boolean }) {
  return rows.map((r) => (
    <p key={r.itemID}>
      {zh ? "原项已做部分" : "Previously completed"} · {r.line.label} · {r.done}{" "}
      {unit(r.line.unit === "per-hour", zh)} ·{" "}
      {money(r.retainedMinor, r.line.priceSnapshot.currency)}
    </p>
  ));
}
const unit = (minute: boolean, zh: boolean) =>
  minute ? (zh ? "分钟" : "min") : zh ? "次" : "actions";
export default function CustomerDelivery({
  caseID,
  customerID,
  originalStage,
  zh,
}: {
  caseID: number;
  customerID: number;
  originalStage: string;
  zh: boolean;
}) {
  const c = useDelivery(caseID, customerID, false);
  const funds = useFunds();
  const reread = useEffectEvent(() => funds?.reload());
  useEffect(() => {
    if (c.notice === "saved" || c.notice === "conflict") reread();
  }, [c.notice]);
  const v = c.view && "customerID" in c.view ? c.view : undefined;
  const t = (en: string, cn: string) => (zh ? cn : en);
  const actions = {
    accept: t("Accept delivery", "验收本项"),
    cancel: t("Accept completed work and cancel the rest", "认可已做部分并取消余量"),
    dispute: t("Raise a dispute", "提出争议"),
    continue: t("Request replanning", "同意重新安排"),
    confirm: t("Agree to this change", "同意本次变更"),
    decline: t("Decline this change", "拒绝本次变更"),
  };
  return (
    <>
      {!v && (
        <p>
          {t("Original case status", "原服务单阶段")} · {originalStage}
        </p>
      )}
      <DeliveryPanel control={c} zh={zh}>
        {v && (
          <>
            <Stage stage={v.stage} zh={zh} />
            <h3>
              {t("Current agreement", "当前约定")} ·{" "}
              {money(v.agreement.totalMinor, v.agreement.currency)}
            </h3>
            <Terms value={v.agreement} zh={zh} />
            <Retained rows={v.agreement.retained} zh={zh} />
            {!v.canDecide && (
              <p>{t("Delivery decisions require separate permission.", "交付决定需单独授权。")}</p>
            )}
            {v.items.map((i) => {
              const measure = unit(i.unit === "minute", zh);
              const completed = t("Completed", "已做") + " " + i.done + " " + measure;
              const rest = t("Remaining", "余量") + " " + i.remaining + " " + measure;
              return (
                <article key={i.target.itemID} data-status={i.status}>
                  <h4>
                    {i.label} · {statusText(i.status, zh)}{" "}
                    {i.archived && t("(archived)", "（原项已封存）")}
                  </h4>
                  <p>
                    {completed} · {rest}
                  </p>
                  <Schedule value={i.schedule} zh={zh} />
                  {publicLine(i.line, v.agreement.currency, zh)}
                  {i.reports.map((r, n) => (
                    <p key={n}>
                      {r.performedAt} · {r.amount} {measure} · {r.summary}
                    </p>
                  ))}
                  <p>
                    {t("Aftercare", "售后联系")} · {i.aftercare.name} · {i.aftercare.duty}
                  </p>
                  {i.options.map((choice) => (
                    <button
                      key={choice}
                      type="button"
                      data-action={choice}
                      onClick={() =>
                        void c.open((next) => {
                          if (!("customerID" in next)) return;
                          const item = next.items.find((x) => x.target.itemID === i.target.itemID);
                          if (!item?.options.includes(choice)) return;
                          return {
                            label: [i.label, actions[choice], completed, rest].join(" · "),
                            reason: choice !== "accept",
                            intent: {
                              ...item.target,
                              protocol: "delivery-decision-v1",
                              choice,
                              explicit: true,
                              ...(choice === "cancel"
                                ? { acceptCompleted: item.done, cancelRemaining: item.remaining }
                                : {}),
                            },
                          };
                        })
                      }
                    >
                      {actions[choice]}
                    </button>
                  ))}
                </article>
              );
            })}
            {v.amendments.length > 0 && <h3>{t("Changes and history", "变更与历史版本")}</h3>}
            {v.amendments.map((a) => {
              const amount = (n: number) => money(n, a.terms.currency);
              const parties = [
                ...v.items.map((i) => i.line),
                ...a.lines.flatMap((m) => [m.next, m.original]),
                ...(a.retained?.map((r) => r.line) ?? []),
              ];
              const plan = a.paymentPlan?.flatMap((l) => {
                const row = parties.find((line) => line?.lineId === l.lineId);
                return row
                  ? [
                      {
                        ...l,
                        label: row.label,
                        payeeName: row.responsibilitySnapshot.payee.name,
                        beneficiary: row.paymentArrangement.collection?.beneficiary.name,
                      },
                    ]
                  : [];
              });
              const complete = !a.paymentPlan || plan?.length === a.paymentPlan.length;
              const totals =
                amount(a.previousTotalMinor) +
                " → " +
                amount(a.totalMinor) +
                " (" +
                (a.deltaMinor > 0 ? "+" : "") +
                amount(a.deltaMinor) +
                ")";
              return (
                <article key={a.amendmentID} data-version={a.status}>
                  <h4>
                    #{a.amendmentID} · {statusText(a.status, zh)}
                  </h4>
                  <p>{totals}</p>
                  <p>
                    {t("Expires", "有效期至")} · {a.expiresAt}
                  </p>
                  <Terms value={a.terms} zh={zh} />
                  <Retained rows={a.retained ?? []} zh={zh} />
                  {plan && (
                    <div data-amendment-plan="">
                      <h4>{t("Proposed payment plan", "变更后的付款计划")}</h4>
                      {complete ? (
                        <PaymentLines lines={plan} zh={zh} />
                      ) : (
                        <p>{t("Plan incomplete", "付款条款不完整")}</p>
                      )}
                      <p>
                        {t(
                          "This change does not authorize transfers. Review each transfer separately after signing.",
                          "改约不授权转用款项。签认后请另行逐笔核对。",
                        )}
                      </p>
                    </div>
                  )}
                  {a.lines.map((m, n) => (
                    <div key={n}>
                      <strong>
                        {
                          {
                            keep: t("Unchanged", "不变"),
                            replace: t("Replacement", "替换"),
                            add: t("Added", "新增"),
                            remove: t("Removed", "移除"),
                          }[m.action]
                        }
                      </strong>
                      {m.original && publicLine(m.original, a.terms.currency, zh)}
                      {"done" in m && (
                        <p>
                          {t("Accept completed", "认可已做")} {m.done}{" "}
                          {unit(m.unit === "minute", zh)} · {amount(m.retainedMinor)}
                          <br />
                          {t("Cancel remainder", "取消余量")} {m.remaining}{" "}
                          {unit(m.unit === "minute", zh)} · {amount(m.cancelledMinor)}
                        </p>
                      )}
                      {m.next && m.action !== "keep" && (
                        <div>
                          {t("New commitment", "新约定")} · {amount(m.newMinor)}
                          {publicLine(m.next, a.terms.currency, zh)}
                        </div>
                      )}
                    </div>
                  ))}
                  {a.status === "sent" && !a.canConfirm && (
                    <p>
                      {t(
                        "Confirmation is unavailable. Check permissions and validity.",
                        "暂不可签认，请核对授权和有效期。",
                      )}
                    </p>
                  )}
                  {(["confirm", "decline"] as const).map(
                    (action) =>
                      (action === "confirm" ? a.canConfirm && complete : a.canDecline) && (
                        <button
                          type="button"
                          key={action}
                          data-action={action}
                          onClick={() =>
                            void c.open((next) => {
                              if (!("customerID" in next)) return;
                              const latest = next.amendments.find(
                                (x) => x.amendmentID === a.amendmentID,
                              );
                              if (
                                !latest ||
                                !(action === "confirm" ? latest.canConfirm : latest.canDecline)
                              )
                                return;
                              return {
                                label:
                                  actions[action] +
                                  (action === "confirm" && plan
                                    ? t(" and the new payment plan", "及新付款计划")
                                    : "") +
                                  " #" +
                                  a.amendmentID +
                                  " · " +
                                  totals +
                                  (action === "confirm" && latest.target.dispositions.length
                                    ? t(
                                        " including all completed and cancelled amounts above",
                                        "，含以上全部已做及取消余量",
                                      )
                                    : ""),
                                intent: {
                                  ...latest.target,
                                  action,
                                  explicit: true,
                                  ...(action === "confirm" &&
                                    latest.paymentPlan && { agree: true }),
                                },
                              };
                            })
                          }
                        >
                          {actions[action]}
                        </button>
                      ),
                  )}
                </article>
              );
            })}
          </>
        )}
      </DeliveryPanel>
    </>
  );
}
