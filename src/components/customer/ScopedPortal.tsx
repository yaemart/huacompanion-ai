import { scrollToOrders } from "./portal-session";
import { FundsBoundary, CustomerFunds } from "./CustomerFunds";
import CustomerDelivery from "./CustomerDelivery";
import { quoteConfirmationSessionHeader } from "../../lib/quote-v3-types";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import type { Locale } from "../../lib/locales";
import { customerCopy, customerStatus, customerNotificationCopy } from "../../lib/customer-copy";
import QuoteRead from "./QuoteRead";
import { QuoteConfirm, useQuoteConfirmation } from "./QuoteConfirm";
import { quoteTimeLabel } from "../../lib/quote-time";
import type { AccessNoticeView } from "../../server/customer/access-notifications";
import type { AccessQuoteView } from "../../server/customer/business-projection";
import type { AccessCaseView } from "../../server/customer/business-projection";
import type { AccessInquiryView, AccessMessageView } from "../../server/customer/access-types";
type Page<T> = {
  confirmationSession?: string;
  docs: T[];
  page: number;
  totalDocs: number;
  hasMore: boolean;
};
function Resource<T>({
  url,
  sectionID,
  initialTarget,
  offer = false,
  zh,
  customerID,
  title,
  render,
  onExpired,
}: {
  sectionID?: string;
  initialTarget?: number | null;
  offer?: boolean;
  url: string;
  zh: boolean;
  customerID: number;
  title: string;
  render: (item: T, sessionBinding?: string) => ReactNode;
  onExpired: (status?: number) => void;
}) {
  const [page, setPage] = useState(1),
    [data, setData] = useState<{ scope: string; value: Page<T> }>(),
    [error, setError] = useState(false);
  const seeking = useRef(initialTarget);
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
          {
            cache: "no-store",
            signal: c.signal,
            headers: offer ? { [quoteConfirmationSessionHeader]: "offer" } : undefined,
          },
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
        if (c.signal.aborted) return;
        if (
          seeking.current &&
          d.hasMore &&
          d.docs.length &&
          page < d.totalDocs &&
          !d.docs.some((row: { id?: unknown } | null) => row?.id === seeking.current)
        ) {
          setPage(page + 1);
          return;
        }
        seeking.current = undefined;
        setData({ scope, value: d });
      } catch {
        if (!c.signal.aborted) setError(true);
      }
    })();
    return () => c.abort();
  }, [scope, url, page, customerID, onExpired, offer]);
  return (
    <section
      id={sectionID}
      className="customer-resource"
      ref={sectionID === "orders" ? scrollToOrders : undefined}
      aria-label={title}
      aria-busy={!value && !error}
    >
      <h2>{title}</h2>
      {error ? (
        <p role="alert">
          {zh ? "读取失败，请刷新后重试" : "Unable to load. Refresh to try again."}
        </p>
      ) : !value ? (
        <p role="status">{zh ? "读取中…" : "Loading…"}</p>
      ) : (
        <>
          {!value.docs.length && (
            <p className="customer-empty">
              {sectionID === "orders"
                ? zh
                  ? "此账号暂无可查看的服务单。"
                  : "No service orders to show for this account."
                : zh
                  ? "暂无记录"
                  : "No records"}
            </p>
          )}
          {value.docs.map((item, i) => (
            <div key={i}>{render(item, value.confirmationSession)}</div>
          ))}
          {(page > 1 || value.hasMore) && (
            <p>
              {zh
                ? "第 " + value.page + " 页，共 " + value.totalDocs + " 条"
                : "Page " + value.page + " · " + value.totalDocs + " records"}
            </p>
          )}
        </>
      )}
      {(page > 1 || value?.hasMore) && (
        <>
          <button disabled={!value || page === 1} onClick={() => setPage(page - 1)}>
            {zh ? "上一页" : "Previous"}
          </button>
          <button disabled={!value?.hasMore} onClick={() => setPage(page + 1)}>
            {zh ? "下一页" : "Next"}
          </button>
        </>
      )}
    </section>
  );
}
export default function ScopedPortal({
  deliveryEnabled = false,
  locale,
  customerID,
  onExpired,
}: {
  locale: Locale;
  deliveryEnabled?: boolean;
  customerID: number;
  onExpired: (status?: number) => void;
}) {
  const t = customerCopy(locale),
    zh = locale === "zh";
  const [inquiry, setInquiry] = useState<Pick<AccessInquiryView, "id" | "reference">>(),
    [selected, setSelected] = useState<number>(),
    [review, setReview] = useState<{ revision: number; caseID?: number }>({ revision: 0 });
  const { revision } = review;
  const reload = useCallback((caseID?: number) => {
    setInquiry(undefined);
    setSelected(caseID);
    setReview((v) => ({ revision: v.revision + 1, caseID }));
  }, []);
  const confirmation = useQuoteConfirmation(customerID, onExpired, reload);
  const status = (v: string) => customerStatus[locale][v] || customerStatus.en[v] || v;
  return (
    <>
      {confirmation.panel(locale)}
      <Resource<AccessInquiryView>
        key={"inquiries:" + revision}
        sectionID="inquiries"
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
        initialTarget={review.caseID}
        sectionID="orders"
        url="/api/business/customer?resource=cases"
        zh={zh}
        customerID={customerID}
        title={t[12]}
        onExpired={onExpired}
        render={(c) => (
          <FundsBoundary enabled={!!c.paymentPlan} caseID={c.id} customerID={customerID} zh={zh}>
            <article className="customer-order">
              <h3>
                {c.title} · {c.inquiryReference}
              </h3>
              {!deliveryEnabled && <p>{status(c.stage)}</p>}
              <p>{c.customerSummary}</p>
              <p>{c.publicArrangement}</p>
              {c.paymentPlan && <CustomerFunds />}
              {deliveryEnabled && (
                <CustomerDelivery
                  originalStage={status(c.stage)}
                  key={customerID + ":" + c.id}
                  caseID={c.id}
                  customerID={customerID}
                  zh={zh}
                />
              )}
              {c.scheduledAt && <p>{quoteTimeLabel(c.scheduledAt, locale)}</p>}
              <p className="customer-permission">
                {c.paymentPlan
                  ? zh
                    ? "请打开报价核对签认权限及付款条款。"
                    : "Open the quote to check confirmation access and payment terms."
                  : c.capabilities.confirmQuote
                    ? zh
                      ? "请核对报价，并明确同意后确认。"
                      : "Review the quote and explicitly agree before confirming."
                    : zh
                      ? "仅可查看；报价确认需要单独授权。"
                      : "View only; quote confirmation requires separate permission."}
              </p>
              <button
                className="customer-quote-toggle"
                aria-expanded={selected === c.id}
                aria-controls={selected === c.id ? "quotes-" + c.id : undefined}
                onClick={() => setSelected(selected === c.id ? undefined : c.id)}
              >
                {selected === c.id
                  ? zh
                    ? "收起报价"
                    : "Hide quotes"
                  : zh
                    ? "查看报价"
                    : "View quotes"}
              </button>
              {selected === c.id && (
                <Resource<AccessQuoteView>
                  sectionID={"quotes-" + c.id}
                  key={"quotes:" + c.id}
                  initialTarget={review.caseID === c.id ? c.latestQuote : undefined}
                  url={"/api/business/customer?resource=quotes&caseID=" + c.id}
                  zh={zh}
                  customerID={customerID}
                  title={t[12] + " · " + c.title + " · #" + c.id}
                  onExpired={onExpired}
                  offer
                  render={(q, sessionBinding) =>
                    q && typeof q === "object" ? (
                      <>
                        <QuoteRead
                          quote={q}
                          locale={locale}
                          caseID={c.id}
                          offer={{
                            customerID,
                            serviceCase: c,
                            sessionBinding,
                            control: confirmation,
                          }}
                        />
                        <QuoteConfirm
                          key={String(q.id) + ":" + q.updatedAt}
                          customerID={customerID}
                          serviceCase={c}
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
            </article>
          </FundsBoundary>
        )}
      />
      <Resource<AccessNoticeView>
        key={"notices:" + revision}
        sectionID="notifications"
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
