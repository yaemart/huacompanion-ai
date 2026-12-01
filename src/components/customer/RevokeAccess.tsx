"use client";
import { useEffect, useRef, useState } from "react";
import type { AccessTarget } from "../../lib/customer-access";
import type { StaffAccessPage } from "../../server/customer/access-staff";
import type { SubmitGrant } from "./grant-input";
import { revocation } from "./revoke-input";
const empty = () => ({ action: "", capability: "", sourceID: "", reason: "" });
export default function RevokeAccess({
  staffID,
  customerID,
  target,
  basis,
  confirmation = 0,
  confirmedKey,
  onGrant,
}: {
  staffID: number;
  customerID: number;
  target: AccessTarget;
  basis?: StaffAccessPage;
  confirmation?: number;
  confirmedKey?: string;
  onGrant: SubmitGrant;
}) {
  const [fields, setFields] = useState(empty),
    [ack, setAck] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const mounted = useRef(true),
    seen = useRef(confirmation),
    last = useRef<{ key: string; signature: string } | undefined>(undefined);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => setAck(""), [basis]);
  useEffect(() => {
    if (seen.current === confirmation) return;
    seen.current = confirmation;
    if (!last.current || last.current.key !== confirmedKey) return;
    if (last.current.signature === JSON.stringify(fields)) {
      setFields(empty());
      setError("");
    } else setError("原请求已确认；后来尚未提交的填写已保留。");
    last.current = undefined;
    setAck("");
  }, [confirmation, confirmedKey, fields]);
  let preview: ReturnType<typeof revocation> | undefined;
  try {
    preview = revocation(staffID, customerID, target, basis, { ...fields, acknowledged: true });
  } catch {}
  const token = preview ? JSON.stringify(preview) : "";
  function edit(next: typeof fields) {
    setFields(next);
    setAck("");
  }
  return (
    <form
      aria-label="撤销授权"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!mounted.current || busy || !preview || !token || ack !== token) return;
        setBusy(true);
        setError("");
        try {
          const confirmed = await onGrant(
            customerID,
            preview.input,
            (key) => {
              last.current = { key, signature: JSON.stringify(fields) };
            },
            preview.expectedReceipt,
          );
          if (!mounted.current) return;
          if (confirmed) {
            last.current = undefined;
            setFields(empty());
            setAck("");
            setError("");
          } else setError("撤销尚未确认，请保留原请求；版本冲突时先重新核对授权。");
        } catch {
          if (mounted.current) setError("撤销尚未确认，请核对原请求恢复状态。");
        } finally {
          if (mounted.current) setBusy(false);
        }
      }}
    >
      <h3>撤销业务授权</h3>
      <p>
        {target.kind === "inquiry" ? "咨询" : "服务单"} #{target.id} · 客户 #{customerID}
        。不解除CRM关系，不影响其他业务。
      </p>
      <fieldset disabled={busy || !basis}>
        <label>
          撤销方式
          <select
            aria-label="撤销方式"
            value={fields.action}
            onChange={(e) => edit({ ...fields, action: e.target.value, sourceID: "" })}
          >
            <option value="">请选择</option>
            <option value="revoke-source">仅撤销一条来源</option>
            <option value="revoke-capability">撤销该能力的全部来源</option>
          </select>
        </label>
        <label>
          撤销能力
          <select
            aria-label="撤销能力"
            value={fields.capability}
            onChange={(e) => edit({ ...fields, capability: e.target.value, sourceID: "" })}
          >
            <option value="">请选择</option>
            <option value="view">查看</option>
            {target.kind === "service-case" && <option value="confirm-quote">报价确认</option>}
          </select>
        </label>
        {fields.action === "revoke-source" && (
          <label>
            当前页有效来源
            <select
              aria-label="撤销来源"
              value={fields.sourceID}
              onChange={(e) => edit({ ...fields, sourceID: e.target.value })}
            >
              <option value="">请选择来源</option>
              {basis?.docs
                .filter((s) => s.revokedAt === null && s.capability === fields.capability)
                .map((s) => (
                  <option key={s.sourceID} value={s.sourceID}>
                    来源 #{s.sourceID}（{s.kind}）
                  </option>
                ))}
            </select>
          </label>
        )}
        <label>
          撤销原因
          <textarea
            aria-label="撤销原因"
            required
            maxLength={4000}
            value={fields.reason}
            onChange={(e) => edit({ ...fields, reason: e.target.value })}
          />
        </label>
        <p>
          原因填写10至2000字摘要，仅在本机会话暂存以恢复原请求，请勿填写完整身份资料。产品授权写入尚未开放。
        </p>
        {preview ? (
          <div role="status" aria-label="撤销影响">
            <p>
              本次移除查看来源 {preview.removed.view} 条、报价确认来源 {preview.removed.confirm}{" "}
              条。
            </p>
            <p>
              剩余查看访问：{preview.remaining.view ? "仍有来源支持" : "无"}；剩余报价确认：
              {preview.remaining.confirm ? "仍有来源支持" : "无"}。
            </p>
            {preview.removed.view > 0 && !preview.remaining.view && (
              <p>最后的查看来源将被撤销；本单全部报价确认来源一并撤销。</p>
            )}
            {preview.remaining.view && <p>其他来源仍支持外部访问；撤销一条来源不等于全部收权。</p>}
          </div>
        ) : (
          <p>选择范围并填写原因后核对影响；来源选择仅含当前页，计数覆盖本目标全部来源。</p>
        )}
        <label>
          <input
            type="checkbox"
            name="revokeAcknowledged"
            checked={!!token && ack === token}
            disabled={!preview}
            onChange={(e) => setAck(e.target.checked ? token : "")}
          />
          我已核对当前撤销范围、级联及剩余访问
        </label>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy || !token || ack !== token}>提交撤销</button>
      </fieldset>
    </form>
  );
}
