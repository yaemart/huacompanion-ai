import { useCallback, useEffect, useState, type ReactNode } from "react";
import type { Locale } from "../../lib/locales";
import { customerCopy, customerStatus, customerNotificationCopy } from "../../lib/customer-copy";
import QuoteRead from "./QuoteRead";
import { QuoteConfirm, useQuoteConfirmation } from "./QuoteConfirm";
import { quoteTimeLabel } from "../../lib/quote-time";
import type { AccessNoticeView } from "../../server/customer/access-notifications";
import type { AccessQuoteView } from "../../server/customer/business-projection";
import type { AccessCaseView } from "../../server/customer/business-projection";
import type { AccessInquiryView, AccessMessageView } from "../../server/customer/access-types";
type Page<T> = { docs: T[]; page: number; totalDocs: number; hasMore: boolean };
function Resource<T>({
  url,
  zh,
  customerID,
  title,
  render,
  onExpired,
}: {
  url: string;
  zh: boolean;
  customerID: number;
  title: string;
  render: (item: T) => ReactNode;
  onExpired: (status?: number) => void;
}) {
  const [page, setPage] = useState(1),
    [data, setData] = useState<{ scope: string; value: Page<T> }>(),
    [error, setError] = useState(false);
  const scope = customerID + ":" + url + ":" + page;
  const value = data?.scope === scope ? data.value : undefined;
  useEffect(() => {
    const c = new AbortController();
    setData(undefined);
    setError(false);
    void (async () => {
      try {
        const r = await fetch(
          url + "&page=" + page + "&limit=25&expectedCustomerID=" + customerID,
          { cache: "no-store", signal: c.signal },
        );
        if (c.signal.aborted) return;
        if ([401, 403, 404].includes(r.status)) {
          onExpired(r.status);
          return;
        }
        if (!r.ok) throw Error();
        const d = await r.json();
        if (
          !Array.isArray(d.docs) ||
          d.page !== page ||
          !Number.isSafeInteger(d.totalDocs) ||
          typeof d.hasMore !== "boolean"
        )
          throw Error();
        if (!c.signal.aborted) setData({ scope, value: d });
      } catch {
        if (!c.signal.aborted) setError(true);
      }
    })();
    return () => c.abort();
  }, [scope, url, page, customerID, onExpired]);
  return (
    <section aria-label={title} aria-busy={!value && !error}>
      <h2>{title}</h2>
      {error ? (
        <p role="alert">
          {zh ? "读取失败，请刷新后重试" : "Unable to load. Refresh to try again."}
        </p>
      ) : !value ? (
        <p role="status">{zh ? "读取中…" : "Loading…"}</p>
      ) : (
        <>
          {!value.docs.length && <p>{zh ? "暂无记录" : "No records"}</p>}
          {value.docs.map((item, i) => (
            <div key={i}>{render(item)}</div>
          ))}
          <p>
            {value.page} · {value.totalDocs}
          </p>
        </>
      )}
      <button disabled={!value || page === 1} onClick={() => setPage(page - 1)}>
        {zh ? "上一页" : "Previous"}
      </button>
      <button disabled={!value?.hasMore} onClick={() => setPage(page + 1)}>
        {zh ? "下一页" : "Next"}
      </button>
    </section>
  );
}
export default function ScopedPortal({
  locale,
  customerID,
  onExpired,
}: {
  locale: Locale;
  customerID: number;
  onExpired: (status?: number) => void;
}) {
  const t = customerCopy(locale),
    zh = locale === "zh";
  const [inquiry, setInquiry] = useState<Pick<AccessInquiryView, "id" | "reference">>(),
    [selected, setSelected] = useState<AccessCaseView>(),
    [revision, setRevision] = useState(0);
  const reload = useCallback(() => {
    setInquiry(undefined);
    setSelected(undefined);
    setRevision((v) => v + 1);
  }, []);
  const confirmation = useQuoteConfirmation(customerID, onExpired, reload);
  const status = (v: string) => customerStatus[locale][v] || customerStatus.en[v] || v;
  return (
    <>
      {confirmation.panel(locale)}
      <Resource<AccessInquiryView>
        key={"inquiries:" + revision}
        url="/api/customer?resource=inquiries"
        zh={zh}
        customerID={customerID}
        title={t[10]}
        onExpired={onExpired}
        render={(q) => (
          <article>
            <p>
              {q.reference} · {status(q.status)} {q.stage && `· ${status(q.stage)}`}
            </p>
            {q.messageState === "available" ? (
              <button onClick={() => setInquiry({ id: q.id, reference: q.reference })}>
                {t[16]}
              </button>
            ) : (
              <p>
                {zh ? "暂无可展示会话，请联系工作人员。" : "No conversation; contact our team."}
              </p>
            )}
          </article>
        )}
      />
      {inquiry && (
        <Resource<AccessMessageView>
          key={"messages:" + inquiry.id}
          url={"/api/customer?resource=messages&inquiryID=" + inquiry.id}
          zh={zh}
          customerID={customerID}
          title={t[16] + " · " + inquiry.reference}
          onExpired={onExpired}
          render={(m) => <p>{m.text}</p>}
        />
      )}
      <Resource<AccessCaseView>
        key={revision}
        url="/api/business/customer?resource=cases"
        zh={zh}
        customerID={customerID}
        title={t[12]}
        onExpired={onExpired}
        render={(c) => (
          <article>
            <h3>
              {c.title} · {c.inquiryReference}
            </h3>
            <p>{status(c.stage)}</p>
            <p>{c.customerSummary}</p>
            <p>{c.publicArrangement}</p>
            {c.scheduledAt && <p>{quoteTimeLabel(c.scheduledAt, locale)}</p>}
            <p>
              {c.capabilities.confirmQuote
                ? zh
                  ? "请核对报价，并明确同意后确认。"
                  : "Review the quote and explicitly agree before confirming."
                : zh
                  ? "仅可查看；报价确认需要单独授权。"
                  : "View only; quote confirmation requires separate permission."}
            </p>
            <button onClick={() => setSelected(c)}>{zh ? "查看报价" : "View quotes"}</button>
          </article>
        )}
      />
      {selected && (
        <Resource<AccessQuoteView>
          key={"quotes:" + selected.id}
          url={"/api/business/customer?resource=quotes&caseID=" + selected.id}
          zh={zh}
          customerID={customerID}
          title={t[12] + " · " + selected.title + " · #" + selected.id}
          onExpired={onExpired}
          render={(q) =>
            q && typeof q === "object" ? (
              <>
                <QuoteRead quote={q} locale={locale} caseID={selected.id} />
                <QuoteConfirm
                  key={String(q.id) + ":" + q.updatedAt}
                  customerID={customerID}
                  serviceCase={selected}
                  quote={q}
                  locale={locale}
                  control={confirmation}
                />
              </>
            ) : (
              <p role="alert">{t[9]}</p>
            )
          }
        />
      )}
      <Resource<AccessNoticeView>
        key={"notices:" + revision}
        url="/api/customer?resource=notifications"
        zh={zh}
        customerID={customerID}
        title={customerNotificationCopy[locale][0]}
        onExpired={onExpired}
        render={(n) => (
          <p>
            {
              customerNotificationCopy[locale][
                n.type === "quote-sent" ? 3 : n.type === "quote-confirmed" ? 4 : 5
              ]
            }{" "}
            · {quoteTimeLabel(n.createdAt, locale)}{" "}
            {n.readAt ? "" : customerNotificationCopy[locale][1]}
          </p>
        )}
      />
    </>
  );
}
