import { useState, type ReactNode } from "react";
import type { CustomerFundsView } from "../../server/finance/customer-overview";
import { amount, proof } from "../finance/desk-client";
type Props = {
  view: CustomerFundsView;
  zh: boolean;
  submit: (action: string, data: Record<string, unknown>) => Promise<void>;
};
const fresh = { objectID: null, expectedRevision: 0 };
const instant = (f: FormData, key: string) => new Date(String(f.get(key))).toISOString();
function Consent({
  label,
  button,
  children,
  send,
}: {
  label: string;
  button: string;
  children?: ReactNode;
  send: (f: FormData) => void;
}) {
  const [agree, setAgree] = useState(false);
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (agree) send(new FormData(e.currentTarget));
      }}
    >
      <fieldset>
        <legend>{button}</legend>
        <div onChange={() => setAgree(false)}>{children}</div>
        <label>
          <input
            type="checkbox"
            required
            checked={agree}
            onChange={(e) => setAgree(e.target.checked)}
          />
          {label}
        </label>
        <button disabled={!agree}>{button}</button>
      </fieldset>
    </form>
  );
}
export function FundsActions({ view, zh, submit }: Props) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const payees = view.lines.filter((l) => l.hintPayee);
  return (
    <>
      {view.supplement && (
        <div data-supplement="">
          <Consent
            label={t(
              "我已核对并同意补签上述付款计划，原报价不变。",
              "I agree to add this plan to the existing quote without changing it.",
            )}
            button={t("补签付款计划", "Sign payment supplement")}
            send={() => void submit("sign-supplement", { ...view.supplement, agree: true })}
          />
        </div>
      )}
      {payees.length > 0 && (
        <form
          data-payment-hint=""
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const line = payees.find((l) => l.lineId === f.get("line"));
            if (line)
              void submit("submit-payment-evidence", {
                ...fresh,
                payee: line.hintPayee,
                currency: line.currency,
                amountMinor: Number(f.get("minor")),
                occurredAt: instant(f, "paid"),
                evidence: proof(f),
              });
          }}
        >
          <fieldset>
            <legend>{t("提交已有付款线索", "Report an existing payment")}</legend>
            <p>
              {t(
                "只接受已登记的凭证编号和摘要。提交后须人工核验。",
                "Use a registered evidence reference and digest. Our team will verify it.",
              )}
            </p>
            <label>
              {t("收款方", "Payee")}
              <select name="line" required>
                {payees.map((l) => (
                  <option key={l.lineId} value={l.lineId}>
                    {l.label} · {l.payeeName} · {l.currency}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t("金额（最小货币单位，如分）", "Amount in minor units")}
              <input name="minor" type="number" required min="1" step="1" max="1000000000" />
            </label>
            <label>
              {t("付款时间（本地）", "Payment time (local)")}
              <input type="datetime-local" required name="paid" />
            </label>
            <label>
              {t("凭证来源", "Source")}
              <select name="source">
                <option value="bank">{t("银行", "Bank")}</option>
                <option value="provider">{t("服务商", "Provider")}</option>
                <option value="channel">{t("渠道", "Channel")}</option>
              </select>
            </label>
            <label>
              {t("凭证编号", "Evidence reference")}
              <input name="reference" required maxLength={36} autoComplete="off" />
            </label>
            <label>
              {t("凭证摘要", "Evidence digest")}
              <input name="contentDigest" required pattern="[a-f0-9]{64}" autoComplete="off" />
            </label>
            <button>{t("提交线索", "Submit report")}</button>
          </fieldset>
        </form>
      )}
      {view.transfers?.choices.map(({ from, choice }) => {
        const entry = choice.entries[0];
        const line = view.lines.find((l) => l.lineId === entry.lineId)!;
        const index = line.installments.findIndex((i) => i.installmentID === entry.installmentID);
        return (
          <div data-transfer="" key={entry.allocationKey + entry.installmentID}>
            <Consent
              button={t("授权本笔转用", "Authorize this transfer")}
              label={t(
                "我仅同意将本笔指定金额转至所列分期。授权不代表已执行。",
                "I authorize this amount for this installment only. This does not execute the transfer.",
              )}
              send={(f) =>
                void submit("authorize-transfer", {
                  ...fresh,
                  ...choice,
                  entries: [{ ...entry, amountMinor: Number(f.get("minor")) }],
                  agree: true,
                  expiresAt: instant(f, "expiry"),
                })
              }
            >
              <p>
                {t("原分期", "Original installment")} {from.slice(-8)} · {t("原分配", "Allocation")}{" "}
                {entry.allocationKey.slice(-8)} → {line.label} · {line.payeeName} ·{" "}
                {t("分期", "Installment")} {index + 1}
              </p>
              <label>
                {t("转用金额（最小货币单位），上限", "Amount in minor units, up to")}{" "}
                {amount(entry.amountMinor, entry.currency)}
                <input
                  type="number"
                  name="minor"
                  min="1"
                  max={entry.amountMinor}
                  step="1"
                  required
                />
              </label>
              <label>
                {t("授权截止时间（本地）", "Consent expiry (local)")}
                <input type="datetime-local" name="expiry" required />
              </label>
            </Consent>
          </div>
        );
      })}
      {view.transfers?.revocations.map((r) => (
        <div data-revoke="" key={r.objectID}>
          <Consent
            button={t("撤回授权", "Revoke consent")}
            label={t("我确认撤回这笔未执行授权。", "Revoke this unexecuted consent.")}
            send={() =>
              void submit("revoke-transfer", {
                objectID: r.objectID,
                expectedRevision: 1,
                consentDigest: r.consentDigest,
              })
            }
          >
            <p>
              #{r.objectID} · {t("计划版本", "Plan version")} {r.termsVersion} ·{" "}
              {t("授权截止", "Expiry")} {r.expiresAt}
            </p>
            {r.entries.map((e) => (
              <p key={e.allocationKey}>
                {e.allocationKey.slice(-8)} → {e.installmentID.slice(-8)} ·{" "}
                {amount(e.amountMinor, e.currency)}
              </p>
            ))}
          </Consent>
        </div>
      ))}
    </>
  );
}
type Refund = NonNullable<CustomerFundsView["refunds"]>[number];
const labels = {
  requested: ["已申请，待核定", "Requested • under review"],
  proposed: ["方案待确认", "Offer ready"],
  agreed: ["已同意，待审批", "Agreed • awaiting approval"],
  approved: ["已批准，待处理", "Approved • awaiting processing"],
  processing: ["处理中", "Processing"],
  unknown: ["待查证，请勿重复申请", "Status unknown • do not resubmit"],
  recorded: ["已登记，待核实", "Recorded • awaiting verification"],
  verified: ["已核实退款", "Refund verified"],
  reversed: ["已冲正", "Reversed"],
  cancelled: ["已撤销", "Cancelled"],
  failed: ["已确认未执行", "Confirmed not executed"],
  expired: ["已过期，请联系华伴", "Expired • contact Huaban"],
  changed: ["依据有变化，请重新核对", "Details changed • review needed"],
  rejected: ["未获批准", "Declined"],
  pending: ["待补充核定依据", "Review pending"],
  "partially-cancelled": ["部分撤销", "Partially cancelled"],
  mixed: ["分笔处理中", "See each payment below"],
} satisfies Record<Refund["status"], [string, string]>;

function RefundPlan({ refund: r, view, zh, submit }: Props & { refund: Refund }) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const status = (v: Refund["status"]) => labels[v][zh ? 0 : 1];
  const currency = r.destinations[0].currency;
  const money = (n: string | number | null) =>
    n === null ? t("待单独核定", "Separate review") : amount(n, currency);
  const reasons = {
    cancellation: t("取消", "Cancellation"),
    partial: t("部分完成", "Partial service"),
    late: t("迟到", "Late arrival"),
    reschedule: t("改期", "Rescheduled"),
    "provider-exit": t("服务方退出", "Provider withdrawal"),
    overpayment: t("多付款", "Overpayment"),
  };
  return (
    <article data-refund-status={r.status}>
      <header>
        <strong>
          {t("退款", "Refund")} #{r.objectID}
        </strong>
        <span>{status(r.status)}</span>
      </header>
      <p>
        {t("退改条款", "Refund terms")} v{r.refundTermsVersion}
        {r.planVersion > 0 && " · " + t("方案", "Offer") + " v" + r.planVersion}
        {r.reason && " · " + reasons[r.reason]}
      </p>
      {r.expiresAt && (
        <p>
          {t("有效期至", "Valid until")}{" "}
          <time dateTime={r.expiresAt}>
            {new Date(r.expiresAt).toLocaleString(zh ? "zh-CN" : "en-GB", {
              timeZone: "Asia/Shanghai",
              hour12: false,
            })}{" "}
            {t("北京时间", "China time")}
          </time>
        </p>
      )}
      {r.lines.map((l, i) => {
        const name = view.lines.find((x) => x.lineId === l.lineId)?.label;
        const unit =
          l.unit === "minute"
            ? t("分钟", "minutes")
            : l.unit === "payment"
              ? t("笔", "payments")
              : t("次", "units");
        return (
          <div className="refund-line" key={i}>
            <strong>
              {name ?? (l.lineId ? t("原服务", "Original service") : t("多付款", "Overpayment"))} ·{" "}
              {money(l.requestedMinor)}
            </strong>
            <p>{l.publicNote}</p>
            {l.lineId && (
              <p>
                {t("已完成", "Completed")} {l.done} {unit} · {t("剩余", "Remaining")} {l.remaining}{" "}
                {unit}
                {l.disputed && t(" · 争议中", " · Disputed")}
              </p>
            )}
            {l.retainedMinor !== null && l.limitMinor !== null && (
              <p>
                {t(
                  "以下金额按方案核定时计算，已退和已占用不含本笔。",
                  "At the time of assessment, refunded and held amounts exclude this refund.",
                )}
              </p>
            )}
            {l.retainedMinor !== null && (
              <dl>
                <div>
                  <dt>{t("保留对价", "Retained")}</dt>
                  <dd>{money(l.retainedMinor)}</dd>
                </div>
                <div>
                  <dt>{t("可退费用", "Refundable fees")}</dt>
                  <dd>{money(l.refundableFeeMinor)}</dd>
                </div>
                <div>
                  <dt>{t("不退费用", "Non-refundable fees")}</dt>
                  <dd>{money(l.nonRefundableFeeMinor)}</dd>
                </div>
                {l.limitMinor !== null && (
                  <>
                    <div>
                      <dt>{t("已退", "Refunded")}</dt>
                      <dd>{money(l.refundedMinor)}</dd>
                    </div>
                    <div>
                      <dt>{t("已占用", "On hold")}</dt>
                      <dd>{money(l.heldMinor)}</dd>
                    </div>
                    <div>
                      <dt>{t("可退上限", "Refund limit")}</dt>
                      <dd>{money(l.limitMinor)}</dd>
                    </div>
                  </>
                )}
              </dl>
            )}
            {r.destinations
              .filter((d) => d.lineIndex === i)
              .map((d, j) => (
                <p key={j}>
                  {d.route === "original"
                    ? t("原路退回", "Original payment")
                    : t("去向待核定", "Route under review")}{" "}
                  · {d.paymentLabel} · {money(d.amountMinor)} · {status(d.status)}
                  {d.verifiedMinor > 0 &&
                    " · " + t("已核实", "Verified") + " " + money(d.verifiedMinor)}
                  {d.reversedMinor > 0 &&
                    " · " + t("已冲正", "Reversed") + " " + money(d.reversedMinor)}
                </p>
              ))}
          </div>
        );
      })}
      {r.status === "proposed" && r.agreement && (
        <div data-refund-agree="">
          <Consent
            key={r.agreement}
            label={t(
              "我已核对每笔退款金额、计算依据和原路去向，同意当前方案。",
              "I have reviewed the calculation, amounts and original payment routes and agree to this offer.",
            )}
            button={t("同意退款方案", "Agree to refund offer")}
            send={() => void submit("agree-refund", { token: r.agreement, agree: true })}
          />
        </div>
      )}
    </article>
  );
}

export function Refunds(props: Props & { reload: () => void }) {
  const { view, zh, submit, reload } = props;
  const t = (cn: string, en: string) => (zh ? cn : en);
  const sources = view.refundSources ?? [];
  if (!sources.length && !view.refunds?.length) return null;
  return (
    <section data-refunds="" aria-label={t("退款进度", "Refunds")}>
      <header>
        <h4>{t("退款进度", "Refunds")}</h4>
        <button type="button" onClick={reload}>
          {t("刷新进度", "Refresh status")}
        </button>
      </header>
      {view.refunds?.map((r) => (
        <RefundPlan key={r.objectID + "." + r.revision} refund={r} {...props} />
      ))}
      {sources.map((s) => {
        const line = view.lines.find((l) => l.lineId === s.lineId);
        const index =
          line?.installments.findIndex((i) => i.installmentID === s.installmentID) ?? -1;
        return (
          <details key={s.token}>
            <summary>
              {t("申请退款", "Request a refund")} ·{" "}
              {line?.label ??
                (s.lineId ? t("原服务", "Original service") : t("多付款", "Overpayment"))}
              {index >= 0 && " · " + t("分期 ", "Instalment ") + (index + 1)} · {s.paymentLabel}
            </summary>
            <form
              data-refund-request=""
              autoComplete="off"
              onSubmit={(e) => {
                e.preventDefault();
                const f = new FormData(e.currentTarget);
                const value = String(f.get("amount") ?? "").trim();
                const reason = String(f.get("reason") ?? "").trim();
                const [whole, cents = ""] = value.split(".");
                const amountMinor = Number(whole) * 100 + Number(cents.padEnd(2, "0"));
                if (
                  !reason ||
                  !Number.isSafeInteger(amountMinor) ||
                  amountMinor < 1 ||
                  amountMinor > Number(s.limitMinor)
                )
                  return;
                void submit("request-refund", { token: s.token, amountMinor, reason });
              }}
            >
              <p>
                {t("可申请上限", "Request limit")} {amount(s.limitMinor, s.currency)} ·{" "}
                {t(
                  "仅退原付款，申请后仍需核定。",
                  "Original payment only. Requests are subject to review.",
                )}
              </p>
              <label>
                {t("申请金额", "Amount")} ({s.currency})
                <input
                  name="amount"
                  type="number"
                  inputMode="decimal"
                  min="0.01"
                  step="0.01"
                  max={Number(s.limitMinor) / 100}
                  required
                  onInput={(e) =>
                    e.currentTarget.setCustomValidity(
                      /^\d+(\.\d{1,2})?$/.test(e.currentTarget.value)
                        ? ""
                        : t("请输入最多两位小数的金额", "Use up to two decimal places"),
                    )
                  }
                />
              </label>
              <label>
                {t("申请原因（请勿填写银行卡或证件号码）", "Reason (omit bank and ID numbers)")}
                <input required name="reason" maxLength={500} pattern=".*\S.*" />
              </label>
              <button>{t("提交退款申请", "Submit refund request")}</button>
            </form>
          </details>
        );
      })}
    </section>
  );
}
