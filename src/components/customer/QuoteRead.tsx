import type { Locale } from "../../lib/locales";
import { customerCopy, customerStatus } from "../../lib/customer-copy";
import { quoteTimeLabel } from "../../lib/quote-time";
import type { AccessQuoteView } from "../../server/customer/business-projection";
export default function QuoteRead({
  quote: q,
  locale,
}: {
  quote: AccessQuoteView;
  locale: Locale;
}) {
  const t = customerCopy(locale),
    zh = locale === "zh";
  const text = (value: unknown) => (typeof value === "string" ? value : "");
  const minor = (value: unknown) =>
    typeof value === "number" && Number.isSafeInteger(value) && value >= 0;
  if (
    !/^[A-Z]{3}$/.test(text(q.currency)) ||
    !minor(q.totalMinor) ||
    !Array.isArray(q.lines) ||
    q.lines.some(
      (l) =>
        !l ||
        typeof l !== "object" ||
        !minor(l.unitMinor) ||
        !Number.isFinite(l.quantity) ||
        l.quantity <= 0,
    )
  )
    return <p role="alert">{t[9]}</p>;
  const money = new Intl.NumberFormat(locale, { style: "currency", currency: text(q.currency) });
  const amount = (value: unknown) => money.format((value as number) / 100);
  const status =
    customerStatus[locale][text(q.status)] || customerStatus.en[text(q.status)] || t[9];
  return (
    <article>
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
