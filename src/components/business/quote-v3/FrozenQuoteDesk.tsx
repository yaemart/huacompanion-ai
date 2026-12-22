"use client";
import { useEffect, useState } from "react";
import type { StaffFrozenContracts } from "../../../server/business/quote-v3-staff-read";
import { staffVersion } from "../../../lib/staff-display";
import { FrozenQuote } from "./FrozenQuote";
import { Editor, type CopyControls } from "./Editor";
import { Review } from "./Review";
import { StaffFunds } from "../../finance/StaffFunds";
import { Send } from "./Send";

export function FrozenQuoteDesk({
  caseID,
  staffID,
  teamID,
  onDenied,
  onUnavailable,
  copy,
}: {
  caseID: number;
  staffID: number;
  teamID: number | undefined;
  onDenied: () => void;
  onUnavailable: () => void;
  copy?: CopyControls;
}) {
  const [data, setData] = useState<StaffFrozenContracts | null>();
  const [fundsMessage, setFundsMessage] = useState("");
  const [refresh, setRefresh] = useState(0);
  const [notice, setNotice] = useState<{ quote: number; message: string }>();
  function reload() {
    setData(undefined);
    setRefresh((n) => n + 1);
  }
  function scopeChanged(status: number) {
    if (status === 409) reload();
    else if (status === 404) onUnavailable();
    else onDenied();
  }
  useEffect(() => {
    let active: AbortController | undefined;
    const hide = () => {
      active?.abort();
      setData(undefined);
    };
    const read = async () => {
      hide();
      if (document.hidden || !document.hasFocus()) return;
      const attempt = new AbortController();
      active = attempt;
      const query = new URLSearchParams({
        resource: "frozen-quotes",
        id: String(caseID),
        expectedActorID: String(staffID),
      });
      try {
        const response = await fetch("/api/business?" + query, {
          cache: "no-store",
          signal: attempt.signal,
        });
        if (attempt.signal.aborted) return;
        if (response.status === 401 || response.status === 403) return onDenied();
        if (response.status === 404) return onUnavailable();
        if (!response.ok) throw Error();
        const result: StaffFrozenContracts = await response.json();
        if (
          result.actorID !== staffID ||
          result.caseID !== caseID ||
          !Array.isArray(result.quotes) ||
          !result.quotes.every((q) => q.lineFormat === 3 && q.serviceCase === caseID)
        )
          throw Error();
        if (!attempt.signal.aborted) setData(result);
      } catch {
        if (!attempt.signal.aborted) setData(null);
      }
    };
    const visibility = () => (document.hidden ? hide() : void read());
    window.addEventListener("blur", hide);
    window.addEventListener("pagehide", hide);
    window.addEventListener("focus", read);
    window.addEventListener("pageshow", read);
    document.addEventListener("visibilitychange", visibility);
    void read();
    return () => {
      active?.abort();
      window.removeEventListener("blur", hide);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("focus", read);
      window.removeEventListener("pageshow", read);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [caseID, staffID, refresh, onDenied, onUnavailable]);
  useEffect(() => {
    if (data && /^#quote-\d+$/.test(location.hash))
      document.getElementById(location.hash.slice(1))?.focus();
  }, [data]);
  return (
    <section aria-label="冻结报价">
      <h1>服务单 #{caseID} 的冻结报价</h1>
      <button type="button" onClick={reload}>
        重新核验报价
      </button>
      {data === null ? (
        <p role="alert">暂时无法核验此员工和服务单的报价，请重新登录或刷新。</p>
      ) : !data ? (
        <p role="status">正在核验员工身份和服务单…</p>
      ) : data.quotes.length || data.finance ? (
        <>
          {fundsMessage && data.finance && <p role="status">{fundsMessage}</p>}
          {copy && data.finance && data.teamID === teamID && (
            <StaffFunds
              key={[data.actorID, data.teamID, caseID, data.caseRevision, refresh].join(":")}
              data={data}
              reload={(message) => {
                setFundsMessage(message);
                reload();
              }}
              locked={copy.locked || !!copy.work}
            />
          )}
          {data.quotes.map((q) => {
            const DraftAction = q.reviewStatus === "approved" ? Send : Review;
            return (
              <FrozenQuote key={q.id} quote={q}>
                {notice?.quote === q.id && (
                  <p role="status">
                    {staffVersion(q.revision)} · {notice.message}
                  </p>
                )}
                {copy &&
                  data.teamID === teamID &&
                  q.status === "draft" &&
                  (!data.finance || data.finance.review?.quoteID === q.id) && (
                    <DraftAction
                      key={[data.teamID, data.caseRevision, q.updatedAt].join(":")}
                      data={data}
                      quote={q}
                      submit={(body) => {
                        setNotice(undefined);
                        return copy.submit(body);
                      }}
                      locked={
                        copy.locked ||
                        copy.work?.binding ===
                          [staffID, caseID, data.teamID, data.caseRevision].join(":")
                      }
                      scopeChanged={scopeChanged}
                      settled={(message) => {
                        setNotice({ quote: q.id, message });
                        reload();
                      }}
                    />
                  )}
              </FrozenQuote>
            );
          })}
          {copy && <Editor {...copy} data={data} scopeChanged={scopeChanged} reload={reload} />}
        </>
      ) : (
        <p>此服务单没有冻结报价。</p>
      )}
    </section>
  );
}
