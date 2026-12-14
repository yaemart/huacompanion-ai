import type { CustomerQuoteOffer } from "./quote-v3/Confirm";
import CustomerQuoteRead from "./quote-v3/Read";
import type { Locale } from "../../lib/locales";
import { customerCopy, customerStatus } from "../../lib/customer-copy";
import { quoteAmounts, quoteCurrencies } from "../../lib/business";
import { quoteTimeLabel } from "../../lib/quote-time";
import type { AccessQuoteView } from "../../server/customer/business-projection";
export default function QuoteRead({
  quote: q,
  locale,
  caseID,
  offer,
}: {
  quote: AccessQuoteView;
  locale: Locale;
  caseID: number;
  offer?: CustomerQuoteOffer;
}) {
  if (q.lineFormat === 3)
    return <CustomerQuoteRead quote={q} locale={locale} caseID={caseID} offer={offer} />;
  const t = customerCopy(locale),
    zh = locale === "zh";
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  try {
    if (
      !quoteCurrencies.some((code) => code === q.currency) ||
      quoteAmounts(q.lines).totalMinor !== q.totalMinor
    )
      throw Error();
  } catch {
    return (
      <p role="alert">
        {zh
          ? "报价金额暂无法核实，请联系工作人员。"
          : "Quote amounts could not be verified. Contact our team."}
      </p>
    );
  }
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: text(q.currency) });
  const amount = (value: unknown) => money.format((value as number) / 100);
  const status =
    customerStatus[locale][text(q.status)] || customerStatus.en[text(q.status)] || t[9];
  return (
    <article style={{ overflowWrap: "anywhere" }}>
      <h3>
        {text(q.title)} · {t[24]} {typeof q.revision === "number" ? q.revision : "—"} · {status}
      </h3>
      {(
        [
          ["scope", 18],
          ["included", 19],
          ["excluded", 20],
          ["terms", 21],
        ] as const
      ).map(
        ([field, label]) =>
          text(q[field]) && (
            <p key={field}>
              <strong>{t[label]}: </strong>
              {text(q[field])}
            </p>
          ),
      )}
      <ul>
        {q.lines.map((l, i) => (
          <li key={l.lineId ?? i}>
            {l.label} × {l.quantity} · {amount(l.unitMinor)}
            {l.lineId && (
              <dl>
                <dt>{zh ? "实际服务方" : "Service provider"}</dt>
                <dd>{l.serviceName}</dd>
                <dt>{zh ? "签约方" : "Contracting party"}</dt>
                <dd>{l.contractName}</dd>
                <dt>{zh ? "收款方" : "Payee"}</dt>
                <dd>{l.payeeName}</dd>
              </dl>
            )}
            {(l.collectionNotice || l.customerNotice) && (
              <p>{l.collectionNotice || l.customerNotice}</p>
            )}
          </li>
        ))}
      </ul>
      <p>
        <strong>
          {t[22]}: {amount(q.totalMinor)}
        </strong>
      </p>
      <p>
        {t[23]}: {quoteTimeLabel(text(q.expiresAt), locale) || "—"}
      </p>
    </article>
  );
}
