"use client";
import { useEffect, useState, type ReactNode } from "react";
import type { ServiceQuote } from "../../../payload-types";
import type { Locale } from "../../lib/locales";
import { customerCopy, customerStatus, customerNotificationCopy } from "../../lib/customer-copy";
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
  onExpired: () => void;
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
        if (r.status === 401 || r.status === 403) {
          onExpired();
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
  onExpired: () => void;
}) {
  const t = customerCopy(locale),
    nt = customerNotificationCopy[locale],
    zh = locale === "zh";
  const [inquiry, setInquiry] = useState<number>(),
    [selected, setSelected] = useState<AccessCaseView>();
  const status = (v: string) => customerStatus[locale][v] || t[9];
  return (
    <>
      <Resource<AccessInquiryView>
        url="/api/customer?resource=inquiries"
        zh={zh}
        customerID={customerID}
        title={t[10]}
        onExpired={onExpired}
        render={(q) => (
          <article>
            <p>
              {q.reference} · {status(q.status)} · {status(q.stage)}
            </p>
            {q.messageState === "available" ? (
              <button onClick={() => setInquiry(q.id)}>{t[16]}</button>
            ) : (
              <p>
                {zh
                  ? "历史会话无记录或暂不可展示，请联系工作人员。"
                  : "No available conversation; contact our team if needed."}
              </p>
            )}
          </article>
        )}
      />
      {inquiry && (
        <Resource<AccessMessageView>
          key={"messages:" + inquiry}
          url={"/api/customer?resource=messages&inquiryID=" + inquiry}
          zh={zh}
          customerID={customerID}
          title={t[16]}
          onExpired={onExpired}
          render={(m) => <p>{m.text}</p>}
        />
      )}
      <Resource<AccessCaseView>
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
            <p>
              {c.capabilities.confirmQuote
                ? zh
                  ? "如需确认报价，请联系工作人员。"
                  : "Contact our team to confirm your quote."
                : zh
                  ? "仅可查看；报价确认需要单独授权。"
                  : "View only; quote confirmation requires separate permission."}
            </p>
            <button onClick={() => setSelected(c)}>{zh ? "查看报价" : "View quotes"}</button>
          </article>
        )}
      />
      {selected && (
        <Resource<Pick<ServiceQuote, "id" | "title" | "revision" | "status">>
          key={"quotes:" + selected.id}
          url={"/api/business/customer?resource=quotes&caseID=" + selected.id}
          zh={zh}
          customerID={customerID}
          title={zh ? "报价" : "Quotes"}
          onExpired={onExpired}
          render={(q) => (
            <article>
              <p>{zh ? "完整报价请联系工作人员。" : "Contact our team for full quote details."}</p>
              <h3>
                {q.title} · {t[24]} {q.revision} · {status(q.status)}
              </h3>
            </article>
          )}
        />
      )}
      <Resource<{ id: number; type: string; createdAt: string; readAt: string | null }>
        url="/api/customer?resource=notifications"
        zh={zh}
        customerID={customerID}
        title={nt[0]}
        onExpired={onExpired}
        render={(n) => (
          <p>
            {nt[n.type === "quote-sent" ? 3 : n.type === "quote-confirmed" ? 4 : 5]} · {n.createdAt}
          </p>
        )}
      />
    </>
  );
}
