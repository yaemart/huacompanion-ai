"use client";
import { useEffect, useState } from "react";
import type { AccessTarget } from "../../lib/customer-access";
import ImportedRevoke from "./ImportedRevoke";
import CrmGrant from "./CrmGrant";
import RevokeAccess from "./RevokeAccess";
import IndependentGrant from "./IndependentGrant";
import { grantBasis, type SubmitGrant } from "./grant-input";
import type { StaffAccessPage } from "../../server/customer/access-staff";
export default function AccessManager({
  customerID,
  target,
  staffID,
  onExpired,
  onGrant,
  onUnavailable,
  confirmation = 0,
  confirmedKey,
}: {
  customerID: number;
  target: AccessTarget;
  staffID: number;
  onExpired: () => void;
  onGrant: SubmitGrant;
  onUnavailable: () => void;
  confirmation?: number;
  confirmedKey?: string;
}) {
  const [page, setPage] = useState(1),
    [data, setData] = useState<{ scope: string; value: StaffAccessPage }>(),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true);
  const [refresh, setRefresh] = useState(0);
  const scope = [staffID, customerID, target.kind, target.id, page, confirmation, refresh].join(
    ":",
  );
  const value = data?.scope === scope ? data.value : undefined;
  useEffect(() => {
    const controller = new AbortController();
    setData(undefined);
    setLoading(true);
    setError("");
    const query = new URLSearchParams({
      resource: "grants",
      customerID: String(customerID),
      targetKind: target.kind,
      targetID: String(target.id),
      page: String(page),
      limit: "25",
      expectedActorID: String(staffID),
    });
    fetch("/api/customer/access?" + query, { cache: "no-store", signal: controller.signal })
      .then(async (r) => {
        if (controller.signal.aborted) return;
        if (r.status === 401 || r.status === 403) {
          onExpired();
          return;
        }
        if (r.status === 404) return onUnavailable();
        if (!r.ok) throw Error("授权资料暂不可用，请重新核验");
        const d = await r.json();
        if (!Array.isArray(d.docs)) throw Error("授权资料暂不可用，请重新核验");
        const basis = grantBasis(d);
        if (!controller.signal.aborted) setData({ scope, value: { ...d, ...basis } });
      })
      .catch((e) => {
        if (!controller.signal.aborted) setError(e instanceof Error ? e.message : "读取失败");
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    return () => controller.abort();
  }, [customerID, target.kind, target.id, staffID, page, onExpired, onUnavailable, scope]);
  return (
    <section aria-label="业务授权来源" aria-busy={loading}>
      <h3>当前业务授权来源</h3>
      <p>
        目标：{target.kind === "inquiry" ? "咨询" : "服务单"} #{target.id}；客户 #{customerID}。
      </p>
      <p>查看与报价确认分别授权。产品授权写入尚未开放；独立授权需明确核对。</p>
      {loading && <p role="status">正在读取授权来源…</p>}
      {error && <p role="alert">{error}</p>}
      {value && (
        <>
          <p>
            第 {value.page} 页，共 {value.totalDocs} 条来源（含已撤销记录）。
          </p>
          {!value.docs.length && <p>当前页无授权来源。</p>}
          <ul>
            {value.docs.map((s) => (
              <li key={s.sourceID}>
                {s.capability === "view" ? "查看" : "报价确认"} · 版本 {s.revision} · 来源 #
                {s.sourceID}（{s.kind}）· {s.revokedAt ? "已撤销" : "有效"}
                <p>代表证据：{s.evidence}</p>
                <p>原因：{s.reason}</p>
              </li>
            ))}
          </ul>
        </>
      )}
      <CrmGrant
        key={"crm:" + [staffID, customerID, target.kind, target.id].join(":")}
        staffID={staffID}
        customerID={customerID}
        target={target}
        basis={value}
        confirmation={confirmation}
        confirmedKey={confirmedKey}
        onGrant={onGrant}
      />
      <RevokeAccess
        key={"revoke:" + [staffID, customerID, target.kind, target.id].join(":")}
        staffID={staffID}
        customerID={customerID}
        target={target}
        basis={value}
        confirmation={confirmation}
        confirmedKey={confirmedKey}
        onGrant={onGrant}
      />
      <ImportedRevoke
        staffID={staffID}
        customerID={customerID}
        target={target}
        basis={value}
        onGrant={onGrant}
        onExpired={onExpired}
        onUnavailable={onUnavailable}
      />
      <IndependentGrant
        key={[staffID, customerID, target.kind, target.id].join(":")}
        staffID={staffID}
        customerID={customerID}
        target={target}
        basis={value}
        confirmation={confirmation}
        confirmedKey={confirmedKey}
        onGrant={onGrant}
      />
      <button type="button" disabled={loading} onClick={() => setRefresh((n) => n + 1)}>
        重新核对授权
      </button>
      <button type="button" disabled={loading || page === 1} onClick={() => setPage(page - 1)}>
        上一页
      </button>
      <button type="button" disabled={loading || !value?.hasMore} onClick={() => setPage(page + 1)}>
        下一页
      </button>
    </section>
  );
}
