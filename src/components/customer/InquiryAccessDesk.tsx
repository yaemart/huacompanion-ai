"use client";
import { useCallback, useEffect, useState } from "react";
import CustomerLink from "./CustomerLink";
import { useAccessRecovery } from "./useAccessRecovery";
import type { readStaffInquiryContext } from "../../server/customer/access-staff";
type Context = Awaited<ReturnType<typeof readStaffInquiryContext>>;
export default function InquiryAccessDesk({
  inquiryID,
  staffID,
  administrator,
}: {
  inquiryID: number;
  staffID: number;
  administrator: boolean;
}) {
  const [context, setContext] = useState<Context>();
  const [error, setError] = useState("");
  const [expired, setExpired] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const expire = useCallback(() => {
    setExpired(true);
    setContext(undefined);
  }, []);
  const target = { kind: "inquiry" as const, id: inquiryID };
  const recovery = useAccessRecovery(staffID, target, expire);
  const { denyStaff, unavailable } = recovery;
  const recheckLookup = useCallback(() => {
    setContext(undefined);
    setRefresh((n) => n + 1);
  }, []);
  useEffect(() => {
    let request: AbortController | undefined,
      generation = 0,
      dead = false;
    function hide() {
      generation++;
      request?.abort();
      setContext(undefined);
    }
    async function show() {
      hide();
      if (dead || expired || document.hidden || !document.hasFocus()) return;
      setError("");
      const stamp = generation,
        controller = new AbortController();
      request = controller;
      const current = () => !dead && !controller.signal.aborted && stamp === generation;
      try {
        const query = new URLSearchParams({
          resource: "inquiry-context",
          inquiryID: String(inquiryID),
          expectedActorID: String(staffID),
        });
        const r = await fetch("/api/customer/access?" + query, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!current()) return;
        if (r.status === 401 || r.status === 403) {
          denyStaff();
          return;
        }
        if (r.status === 404) {
          unavailable();
          throw Error("咨询不可用，请重新核对当前权限。");
        }
        if (!r.ok) throw Error("暂时无法读取咨询，请重试。");
        const d = await r.json();
        if (!current()) return;
        if (
          d?.target?.kind !== "inquiry" ||
          d.target.id !== inquiryID ||
          typeof d.reference !== "string" ||
          typeof d.features?.customerCenter !== "boolean"
        )
          throw Error("咨询上下文无效，请重试。");
        setContext(d);
      } catch (e) {
        if (current()) setError(e instanceof Error ? e.message : "暂时无法读取咨询，请重试。");
      }
    }
    const visibility = () => (document.hidden ? hide() : void show());
    window.addEventListener("blur", hide);
    window.addEventListener("pagehide", hide);
    window.addEventListener("focus", show);
    window.addEventListener("pageshow", show);
    document.addEventListener("visibilitychange", visibility);
    void show();
    return () => {
      dead = true;
      generation++;
      request?.abort();
      window.removeEventListener("blur", hide);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("focus", show);
      window.removeEventListener("pageshow", show);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [inquiryID, staffID, expired, refresh, denyStaff, unavailable]);
  const visibleContext = recovery.targetUnavailable ? undefined : context;
  const original = recovery.originalTarget;
  const originalURL =
    original?.kind === "inquiry"
      ? `/business-center?access=inquiry&recoverInquiry=${original.id}`
      : `/business-center?id=${original?.id}`;
  return (
    <main className="support-shell">
      <h1>咨询独立授权</h1>
      <p>仅管理当前咨询的查看授权，不授予服务单或报价确认权限。产品授权写入尚未开放。</p>
      {expired ? (
        <p role="alert">登录身份已失效，请刷新页面重新登录。</p>
      ) : (
        <>
          {error && <p role="alert">{error}</p>}
          {recovery.targetUnavailable && <p role="alert">咨询不可用，请重新核对当前权限。</p>}
          {!visibleContext && !error && !recovery.targetUnavailable && (
            <p role="status">正在核对咨询范围…</p>
          )}
          <button
            disabled={recovery.busy}
            onClick={() => {
              if (recovery.targetUnavailable) recovery.reload();
              else setRefresh((n) => n + 1);
            }}
          >
            重新核对咨询
          </button>
          {original && (
            <a
              href={originalURL}
              aria-disabled={recovery.busy}
              onClick={(e) => {
                if (!recovery.canNavigate()) e.preventDefault();
              }}
            >
              返回原授权目标恢复
            </a>
          )}
          {visibleContext && (
            <>
              <h2>{visibleContext.reference}</h2>
              {!visibleContext.features.customerCenter ? (
                <p>客户中心未开放。</p>
              ) : (
                <>
                  {recovery.panel}
                  <section inert={recovery.locked}>
                    <CustomerLink
                      key={`${staffID}:${inquiryID}`}
                      standalone
                      inquiryID={inquiryID}
                      target={target}
                      staffID={staffID}
                      administrator={administrator}
                      onDenied={denyStaff}
                      beginWrite={recovery.acquire}
                      onGrant={recovery.start}
                      onUnavailable={unavailable}
                      onLookupUnavailable={recheckLookup}
                      confirmation={recovery.confirmation}
                      confirmedKey={recovery.confirmedKey}
                    />
                  </section>
                </>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}
