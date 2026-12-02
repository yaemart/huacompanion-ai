"use client";
import { useEffect, useRef, useState } from "react";
import type { AccessTarget } from "../../lib/customer-access";
import { validAccessEvidence } from "../../lib/customer-access";
import type { StaffAccessPage } from "../../server/customer/access-staff";
import type { SubmitGrant } from "./grant-input";
import { parseImportedPreview, type ImportedPreview } from "./imported-revoke";
export default function ImportedRevoke({
  staffID,
  customerID,
  target,
  basis,
  onGrant,
  onExpired,
}: {
  staffID: number;
  customerID: number;
  target: AccessTarget;
  basis?: StaffAccessPage;
  onGrant: SubmitGrant;
  onExpired: () => void;
}) {
  const [source, setSource] = useState(""),
    [reason, setReason] = useState(""),
    [data, setData] = useState<ImportedPreview>(),
    [ack, setAck] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const request = useRef<AbortController | undefined>(undefined);
  const sources =
    basis?.docs.filter((s) => s.kind === "legacy-import" && s.revokedAt === null) ?? [];
  const chosen = sources.find((s) => String(s.sourceID) === source);
  const token =
    data && chosen && validAccessEvidence(reason.trim()) ? JSON.stringify([data, reason]) : "";
  useEffect(() => {
    const clear = () => {
      request.current?.abort();
      setSource("");
      setReason("");
      setData(undefined);
      setAck("");
      setBusy(false);
      setError("");
    };
    clear();
    window.addEventListener("blur", clear);
    window.addEventListener("pagehide", clear);
    document.addEventListener("visibilitychange", clear);
    return () => {
      request.current?.abort();
      window.removeEventListener("blur", clear);
      window.removeEventListener("pagehide", clear);
      document.removeEventListener("visibilitychange", clear);
    };
  }, [basis, staffID, customerID, target.kind, target.id]);
  async function preview() {
    request.current?.abort();
    const c = new AbortController();
    request.current = c;
    setData(undefined);
    setAck("");
    setError("");
    setBusy(true);
    try {
      const q = new URLSearchParams({
        resource: "imported-link-preview",
        customerID: String(customerID),
        expectedActorID: String(staffID),
        targetKind: target.kind,
        targetID: String(target.id),
        sourceID: source,
      });
      const r = await fetch("/api/customer/access?" + q, { cache: "no-store", signal: c.signal });
      if (c.signal.aborted) return;
      if (r.status === 401 || r.status === 403) return onExpired();
      if (!r.ok) throw Error();
      const p = parseImportedPreview(await r.json(), customerID);
      if (!p || !p.targets.some((t) => t.kind === target.kind && t.id === target.id)) throw Error();
      if (!c.signal.aborted) setData(p);
    } catch {
      if (!c.signal.aborted) setError("整组范围暂不可核验，请重新读取；不会使用旧预览。");
    } finally {
      if (!c.signal.aborted) setBusy(false);
    }
  }
  return (
    <form
      aria-label="整组导入来源撤销"
      onSubmit={async (e) => {
        e.preventDefault();
        if (busy || !data || !token || ack !== token) return;
        const c = new AbortController();
        request.current = c;
        setBusy(true);
        try {
          const ok = await onGrant(
            customerID,
            {
              action: "revoke-imported-link",
              expectedActorID: staffID,
              customerID,
              legacyLinkID: data.legacyLinkID,
              expectedDigest: data.expectedDigest,
              reason: reason.trim(),
            },
            undefined,
            undefined,
            data,
          );
          if (!c.signal.aborted) {
            setAck("");
            setData(undefined);
            if (ok) {
              setSource("");
              setReason("");
            } else setError("整组撤销尚未确认，请保留原请求并核对恢复状态。");
          }
        } finally {
          if (!c.signal.aborted) setBusy(false);
        }
      }}
    >
      <h3>整组导入来源撤销</h3>
      <p>整组影响咨询及服务单，不解除CRM关系；其他独立／CRM来源仍可能支持访问。</p>
      <fieldset disabled={busy || !basis}>
        <label>
          当前页有效导入来源
          <select
            aria-label="整组导入来源"
            value={source}
            onChange={(e) => {
              request.current?.abort();
              setSource(e.target.value);
              setData(undefined);
              setAck("");
              setError("");
            }}
          >
            <option value="">请选择来源</option>
            {sources.map((s) => (
              <option key={s.sourceID} value={s.sourceID}>
                来源 #{s.sourceID}
              </option>
            ))}
          </select>
        </label>
        {!sources.length && <p>当前页没有有效导入来源；可用原来源分页查找，不支持任意编号定位。</p>}
        <button type="button" disabled={!chosen} onClick={preview}>
          读取整组撤销影响
        </button>
        {data && (
          <div aria-label="整组撤销影响">
            <p>
              旧关联 #{data.legacyLinkID}；整组将移除 {data.changedCount} 条来源。
            </p>
            <ul>
              {data.targets.map((t) => (
                <li key={t.kind + t.id}>
                  {t.kind === "inquiry" ? "咨询" : "服务单"} #{t.id}：移除 {t.changedCount} 条；
                  剩余查看：{t.viewRemains ? "仍有来源" : "无"}；剩余确认：
                  {t.confirmRemains ? "仍有来源" : "无"}。
                  {t.confirmCascades && "最后查看来源移除，该单全部报价确认来源将一并撤销。"}
                </li>
              ))}
            </ul>
          </div>
        )}
        <label>
          整组撤销原因
          <textarea
            aria-label="整组撤销原因"
            maxLength={4000}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setAck("");
            }}
          />
        </label>
        <p>原因10至2000字，仅记录摘要，不填写敏感材料。产品写入尚未开放。</p>
        <label>
          <input
            type="checkbox"
            checked={!!token && ack === token}
            disabled={!token || !data?.changedCount}
            onChange={(e) => setAck(e.target.checked ? token : "")}
          />
          我已核对整组跨目标影响、级联和剩余访问
        </label>
        <button type="submit" disabled={!token || ack !== token || !data?.changedCount}>
          提交整组撤销
        </button>
        {error && <p role="alert">{error}</p>}
      </fieldset>
    </form>
  );
}
