import type { CustomerFundsView } from "../../server/finance/customer-overview";
import type { ReactNode } from "react";
import { FundsContext, useFunds, useFundsSession, type Identity } from "./funds-session";
import { amount } from "../finance/desk-client";
import { FundsActions, Refunds } from "./FundsActions";
export { useFunds };
function Active({ children, ...identity }: Identity & { children: ReactNode }) {
  const session = useFundsSession(identity);
  return <FundsContext.Provider value={session}>{children}</FundsContext.Provider>;
}
export function FundsBoundary({
  enabled,
  children,
  ...identity
}: Identity & { enabled: boolean; children: ReactNode }) {
  return enabled ? (
    <Active key={identity.customerID + ":" + identity.caseID} {...identity}>
      {children}
    </Active>
  ) : (
    children
  );
}
export function CustomerFunds() {
  const session = useFunds();
  if (!session) return null;
  const { view, notice, busy, zh, reload } = session;
  const t = (cn: string, en: string) => (zh ? cn : en);
  return (
    <section data-customer-funds="" aria-busy={busy}>
      <h4>{t("付款计划", "Payment plan")}</h4>
      <p role="status">{notice ?? (!view ? t("正在核对…", "Checking…") : null)}</p>
      {(!view || session.pending) && notice && (
        <button type="button" onClick={reload}>
          {t("重新核验", "Check again")}
        </button>
      )}
      {view && (
        <div data-public-plan="">
          <p>
            {t("报价版本", "Quote version")} {view.quoteRevision} · {t("计划版本", "Plan version")}{" "}
            {view.termsVersion} · {view.signed ? t("已签认", "Signed") : t("待签认", "Unsigned")}
          </p>
          <PaymentLines lines={view.lines} coverage={view.coverage} zh={zh} />
          {!view.coverage && (
            <p>
              {t(
                "此处只显示付款条款，不代表款项已到账。",
                "These terms do not establish receipt of payment.",
              )}
            </p>
          )}
          {!session.pending && (
            <Refunds view={view} zh={zh} submit={session.submit} reload={reload} />
          )}
          {!session.pending && <FundsActions view={view} zh={zh} submit={session.submit} />}
        </div>
      )}
    </section>
  );
}

export function PaymentLines({
  lines,
  coverage,
  zh,
}: {
  lines: CustomerFundsView["lines"];
  coverage?: CustomerFundsView["coverage"];
  zh: boolean;
}) {
  const t = (cn: string, en: string) => (zh ? cn : en);
  const node = {
    schedule: t("安排前", "Scheduling"),
    start: t("开工前", "Start"),
    completion: t("完工", "Completion"),
  };
  const purpose = {
    service: t("服务费", "Service fee"),
    deposit: t("押金", "Deposit"),
    collection: t("代收", "Collected for a third party"),
    direct: t("直付第三方", "Direct to third party"),
  };
  return (
    <>
      {lines.map((l) => (
        <article key={l.lineId}>
          <strong>
            {l.label} · {amount(l.amountMinor, l.currency)}
          </strong>
          <p>
            {purpose[l.purpose]} · {t("收款方", "Payee")} {l.payeeName}
            {l.beneficiary && " · " + t("受益方", "Beneficiary") + " " + l.beneficiary}
          </p>
          {l.prepayment !== "required" && (
            <p>
              {l.prepayment === "waived"
                ? t("免预付", "Prepayment waived")
                : t("零价", "No charge")}
            </p>
          )}
          <ol>
            {l.installments.map((i) => {
              const d = i.deadline;
              const due =
                "at" in d
                  ? d.at
                  : (d.event === "terms-signed"
                      ? t("条款签认后", "After signing")
                      : t("完工签认后", "After completion approval")) +
                    " " +
                    d.afterSeconds +
                    t(" 秒", " seconds");
              const part = coverage?.find((x) => x.installmentID === i.installmentID);
              return (
                <li key={i.installmentID}>
                  {node[i.node]} · {amount(i.amountMinor, i.currency)} · {due}
                  {part && (
                    <p data-funds-coverage="">
                      {t("已核", "Verified")} {amount(part.coveredMinor, i.currency)} ·{" "}
                      {t("缺口", "Gap")} {amount(part.gapMinor, i.currency)}
                      {part.reason === "review" && t(" · 待复核", " · Under review")}
                    </p>
                  )}
                </li>
              );
            })}
          </ol>
          <p>
            {t("退改条款版本", "Refund terms version")} {l.refundTermsVersion} · {l.publicNote}
          </p>
        </article>
      ))}
    </>
  );
}
