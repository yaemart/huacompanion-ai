"use client";
import { FundsBoundary, CustomerFunds } from "./CustomerFunds";
import CustomerDelivery from "./CustomerDelivery";
import { useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import type { Locale } from "@/lib/locales";
import { customerCopy, customerStatus, customerNotificationCopy } from "@/lib/customer-copy";
import ScopedPortal from "./ScopedPortal";
import { LegacyConfirmation, LegacyQuoteConfirm, LegacyQuoteControl } from "./LegacyConfirmation";
import { quoteAnonymous } from "./quote-confirm-draft.ts";
import { retainCustomerConfirmations } from "./quote-v3/coordinator.ts";
import { scrollToOrders, portalEpoch, retainCustomerDeliveries } from "./portal-session";
import QuoteRead from "./QuoteRead";
import { quoteConfirmationSessionHeader } from "../../lib/quote-v3-types";
import type { CustomerQuoteOffer } from "./quote-v3/Confirm";
function LegacyQuoteRead(
  props: Parameters<typeof QuoteRead>[0] & {
    context: Omit<CustomerQuoteOffer, "control" | "track">;
  },
) {
  const control = useContext(LegacyQuoteControl);
  return <QuoteRead {...props} offer={control && { ...props.context, control, track: "legacy" }} />;
}

export default function CustomerPortal({
  locale,
  deliveryEnabled = false,
}: {
  locale: Locale;
  deliveryEnabled?: boolean;
}) {
  const zh = locale === "zh";
  const bilingual = zh || locale === "en";
  const denied = zh
    ? "当前账号无法访问这项记录，请刷新后重新核验权限。"
    : "This account cannot access the record. Refresh to check access again.";
  const t = useMemo(() => customerCopy(locale), [locale]),
    nt = customerNotificationCopy[locale];
  const [data, setData] = useState<any>(null),
    [business, setBusiness] = useState<any>({ cases: [] }),
    [email, setEmail] = useState(""),
    [token, setToken] = useState(""),
    [handle, setHandle] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const epoch = useRef(portalEpoch());
  const visible = useRef(true);
  const authPending = useRef(false);
  const legacyRead = useRef<{ customerID: number; stamp: number } | undefined>(undefined);
  const read = useRef(0);
  const clear = useCallback(() => {
    setData(null);
    setBusiness({ cases: [] });
    setBusy(authPending.current);
  }, []);
  const expired = useCallback(
    (expected?: number, status?: number) => {
      if (expected !== undefined && !epoch.current.current(expected)) return;
      if (status === 401 || status === 403) {
        retainCustomerConfirmations(undefined);
        retainCustomerDeliveries();
      }
      epoch.current.invalidate();
      clear();
      setEmail("");
      setToken("");
      setHandle("");
      setMessage(
        status === 401 ? t[29] : bilingual && (status === 403 || status === 404) ? denied : t[9],
      );
    },
    [clear, t, denied, bilingual],
  );
  const scopedExpired = useCallback(
    (status?: number) => expired(data?.portalStamp, status),
    [data?.portalStamp, expired],
  );
  const refresh = useCallback(async () => {
    const preserve = legacyRead.current;
    legacyRead.current = undefined;
    if (authPending.current) return;
    const stamp = preserve?.stamp ?? epoch.current.begin();
    if (!epoch.current.current(stamp)) return;
    const generation = ++read.current;
    const current = () => epoch.current.current(stamp) && read.current === generation;
    if (!preserve) clear();
    else {
      setBusiness({ cases: [] });
      setData((d: Record<string, unknown> | null) =>
        d ? { ...d, inquiries: [], conversations: [], notifications: [] } : d,
      );
    }
    if (!visible.current) return;
    try {
      await navigator.locks.request(
        "hua-customer-auth",
        { mode: "shared", ifAvailable: true },
        async (lock) => {
          if (!lock || !current() || !visible.current) return;
          const r = await fetch(
            "/api/customer" + (preserve ? "?expectedCustomerID=" + preserve.customerID : ""),
            { cache: "no-store" },
          );
          if (!current()) return;
          if ([401, 403].includes(r.status)) return expired(stamp, r.status);
          if (!r.ok) throw Error();
          const d = await r.json();
          if (!current()) return;
          const anonymous = quoteAnonymous(d);
          if (
            !anonymous &&
            (!d ||
              (d.authenticated !== undefined && d.authenticated !== true) ||
              !Number.isSafeInteger(d.customerID) ||
              d.customerID < 1 ||
              d.customerID > 2147483647 ||
              typeof d.email !== "string" ||
              !d.email ||
              (d.track !== "legacy" && !(d.track === "v1" && d.authenticated === true)))
          )
            throw Error();
          if (!retainCustomerDeliveries(!anonymous ? d.customerID : undefined) && !anonymous)
            throw Error();
          if (!retainCustomerConfirmations(!anonymous ? d.customerID : undefined) && !anonymous)
            throw Error();
          if (!anonymous) setMessage((old) => (old === denied || old === t[29] ? "" : old));
          setData(
            anonymous
              ? { available: d.available, authenticated: false, portalStamp: stamp }
              : { ...d, portalStamp: stamp },
          );
          if (d.email && d.track !== "v1") {
            const b = await fetch("/api/business/customer?expectedCustomerID=" + d.customerID, {
              headers: { [quoteConfirmationSessionHeader]: "offer" },
              cache: "no-store",
            });
            if (!current()) return;
            if ([401, 403, 404].includes(b.status)) return expired(stamp, b.status);
            if (!b.ok) throw Error();
            const value = await b.json();
            if (!Array.isArray(value.cases)) throw Error();
            if (current()) setBusiness({ ...value, loaded: true });
          }
        },
      );
    } catch {
      if (current()) expired();
    }
  }, [clear, expired, denied, t]);
  const reloadLegacy = useCallback(() => {
    if (data?.portalStamp === undefined) return;
    // Consumed synchronously by refresh, before its first await.
    legacyRead.current = { customerID: data.customerID, stamp: data.portalStamp };
    void refresh();
  }, [refresh, data?.customerID, data?.portalStamp]);
  useEffect(() => {
    visible.current = true;
    refresh().catch(() => {});
    const hide = () => {
      visible.current = false;
      if (!authPending.current) epoch.current.invalidate();
      clear();
    };
    const show = () => {
      visible.current = !document.hidden;
      if (visible.current) void refresh().catch(() => {});
    };
    const restore = () => {
      if (!visible.current) show();
    };
    const visibility = () => (document.hidden ? hide() : show());
    const changed = (e: StorageEvent) => {
      if (e.key !== "hua-customer-auth") return;
      epoch.current.invalidate();
      clear();
      if (visible.current) show();
    };
    window.addEventListener("storage", changed);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", hide);
    window.addEventListener("focus", show);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", restore);
    return () => {
      hide();
      window.removeEventListener("storage", changed);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", hide);
      window.removeEventListener("focus", show);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", restore);
    };
  }, [refresh, clear]);
  async function action(action: string) {
    if (authPending.current) return;
    authPending.current = true;
    const stamp = epoch.current.begin();
    if (action !== "request") {
      retainCustomerDeliveries();
      if (action !== "logout") retainCustomerConfirmations(undefined);
      clear();
    }
    setBusy(true);
    setMessage("");
    try {
      const options = { ifAvailable: action !== "logout" };
      await navigator.locks.request("hua-customer-auth", options, async (lock) => {
        if (!lock || !epoch.current.current(stamp)) throw Error();
        localStorage.setItem("hua-customer-auth", crypto.randomUUID());
        const r = await fetch("/api/customer", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action, email, token, handle, locale }),
        });
        const d = await r.json();
        if (!epoch.current.current(stamp)) return;
        if (!r.ok) throw Error();
        if (action === "request") {
          setHandle(d.handle);
          setMessage(t[8]);
        } else {
          setToken("");
          setHandle("");
        }
      });
    } catch {
      if (epoch.current.current(stamp)) {
        setMessage(t[9]);
      }
    } finally {
      authPending.current = false;
      setBusy(false);
      if (action === "logout") {
        setEmail("");
        setToken("");
        setHandle("");
      }
      try {
        localStorage.setItem("hua-customer-auth", crypto.randomUUID());
      } catch {}
      if (action !== "request" && visible.current) await refresh();
    }
  }
  async function markRead(id: number) {
    const stamp = data?.portalStamp ?? epoch.current.begin();
    setBusy(true);
    try {
      const r = await fetch("/api/customer", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "read-notification", id }),
      });
      if (!epoch.current.current(stamp)) return;
      if (r.status === 401 || r.status === 403) return expired(stamp, r.status);
      if (!r.ok) throw Error();
      await refresh();
    } catch {
      if (epoch.current.current(stamp)) setMessage(t[9]);
    } finally {
      if (epoch.current.current(stamp)) setBusy(false);
    }
  }
  const status = (value: string) => customerStatus[locale][value] || value;
  const date = (v: string) =>
    v
      ? new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeStyle: "short" }).format(
          new Date(v),
        )
      : "";
  return (
    <main
      className={bilingual ? "customer-portal" : undefined}
      id="account"
      dir={locale === "ar" ? "rtl" : "ltr"}
      style={{ maxWidth: 960, margin: "40px auto", padding: 24 }}
    >
      <h1>{t[0]}</h1>
      <p>{t[1]}</p>
      <p role="status" aria-live="polite">
        {message}
      </p>
      {!data && (
        <button disabled={busy} onClick={() => void refresh()}>
          {t[17]}
        </button>
      )}
      {data && !data.email && (
        <>
          {!data.available ? (
            <p id="orders">{t[7]}</p>
          ) : (
            <form
              id="orders"
              onSubmit={(e) => {
                e.preventDefault();
                void action(handle ? "verify" : "request");
              }}
            >
              <label>
                {t[2]}
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => {
                    setEmail(e.target.value);
                    setHandle("");
                  }}
                  autoComplete="email"
                />
              </label>
              {handle && (
                <label>
                  {t[4]}
                  <input
                    required
                    value={token}
                    onChange={(e) => setToken(e.target.value.trim())}
                    autoComplete="one-time-code"
                    maxLength={64}
                  />
                </label>
              )}
              <button disabled={busy} type="submit">
                {handle ? t[5] : t[3]}
              </button>
              {handle && (
                <button disabled={busy} type="button" onClick={() => action("request")}>
                  {t[3]}
                </button>
              )}
            </form>
          )}
        </>
      )}
      {data?.email && (
        <>
          <div className="customer-identity">
            <div>
              {bilingual && <small>{zh ? "当前登录账号" : "Signed in as"}</small>}
              <p dir="auto">{data.email}</p>
            </div>
            <button disabled={busy} onClick={() => action("logout")}>
              {t[6]}
            </button>
            <button onClick={() => void refresh().catch(() => setMessage(t[9]))}>{t[17]}</button>
          </div>
          {bilingual && (
            <nav className="customer-jumps" aria-label={zh ? "客户中心导航" : "Account sections"}>
              <a href="#orders">{zh ? "我的订单" : "Orders"}</a>
              <a href="#inquiries">{zh ? "咨询" : "Inquiries"}</a>
              <a href="#notifications">{zh ? "通知" : "Notices"}</a>
            </nav>
          )}
        </>
      )}
      {data?.email && data.track === "v1" && (
        <ScopedPortal
          deliveryEnabled={deliveryEnabled}
          key={String(data.customerID) + ":" + data.portalStamp}
          locale={locale}
          customerID={data.customerID}
          onExpired={scopedExpired}
        />
      )}
      {data?.email && data.track !== "v1" && (
        <LegacyConfirmation
          key={String(data.customerID) + ":" + data.portalStamp}
          customerID={data.customerID}
          locale={locale}
          onExpired={scopedExpired}
          reload={reloadLegacy}
          busy={busy}
        >
          <h2 id="notifications">
            {nt[0]} · {nt[1]} {data.notifications?.filter((n: any) => !n.readAt).length || 0}
          </h2>
          {data.notifications?.map((n: any) => (
            <p key={n.id}>
              {nt[n.type === "quote-sent" ? 3 : n.type === "quote-confirmed" ? 4 : 5]} ·{" "}
              {date(n.createdAt)}{" "}
              {!n.readAt && (
                <button disabled={busy} onClick={() => markRead(n.id)}>
                  {nt[2]}
                </button>
              )}
            </p>
          ))}
          <h2 id="inquiries">{t[10]}</h2>
          {!data.inquiries?.length && <p>{t[11]}</p>}
          {data.inquiries?.map((q: any) => (
            <p key={q.id}>
              {q.reference} · {status(q.status)} {q.stage && `· ${status(q.stage)}`}
            </p>
          ))}
          <h2 id="orders" ref={scrollToOrders}>
            {t[12]}
          </h2>
          {bilingual && business.loaded && !business.cases.length && (
            <p className="customer-empty">
              {zh ? "此账号暂无可查看的服务单。" : "No service orders to show for this account."}
            </p>
          )}
          {business.cases?.map((c: any) => (
            <article className="customer-order" key={c.id}>
              <h3>
                {c.title} · {c.reference}
              </h3>
              {!deliveryEnabled && <p>{status(c.stage)}</p>}
              <p>{c.customerSummary}</p>
              {c.confirmationBlocked && (
                <FundsBoundary
                  enabled
                  customerID={data.customerID}
                  caseID={c.id}
                  zh={locale === "zh"}
                >
                  <CustomerFunds />
                </FundsBoundary>
              )}
              {!c.confirmationBlocked && c.publicArrangement && (
                <p>
                  {t[25]}: {c.publicArrangement} {date(c.scheduledAt)}
                </p>
              )}
              {deliveryEnabled && (
                <CustomerDelivery
                  originalStage={status(c.stage)}
                  caseID={c.id}
                  customerID={data.customerID}
                  zh={locale === "zh"}
                />
              )}
              {c.quotes
                ?.filter(
                  (q: any) =>
                    q && ["sent", "accepted", "superseded", "withdrawn"].includes(q.status),
                )
                .map((q: any) => (
                  <section
                    key={q.id}
                    className="customer-legacy-quote"
                    style={{
                      border: "1px solid #ddd",
                      borderRadius: 12,
                      padding: 20,
                      margin: "16px 0",
                    }}
                  >
                    <LegacyQuoteRead
                      quote={q}
                      locale={locale}
                      caseID={c.id}
                      context={{
                        customerID: data.customerID,
                        serviceCase: {
                          ...c,
                          capabilities: {
                            view: true,
                            confirmQuote: c.confirmationBlocked !== true,
                          },
                        },
                        sessionBinding: c.confirmationSession,
                      }}
                    />
                    <LegacyQuoteConfirm
                      key={String(q.id) + ":" + q.updatedAt}
                      customerID={data.customerID}
                      serviceCase={c}
                      quote={q}
                      locale={locale}
                    />
                  </section>
                ))}
            </article>
          ))}
          {data.conversations?.length > 0 && (
            <>
              <h2>{t[16]}</h2>
              {data.conversations.map((c: any) => (
                <section key={c.id}>
                  {c.messages.map((m: any) => (
                    <p key={m.id}>{m.text}</p>
                  ))}
                </section>
              ))}
            </>
          )}
        </LegacyConfirmation>
      )}
    </main>
  );
}
