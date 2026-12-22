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
