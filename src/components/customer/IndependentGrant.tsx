"use client";
import { useEffect, useRef, useState } from "react";
import type { AccessTarget } from "../../lib/customer-access";
import { independentGrant, type SubmitGrant } from "./grant-input";
const empty = () => ({
  capability: "",
  reason: "",
  evidence: "",
  independent: false,
  representative: false,
});
export default function IndependentGrant({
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
  basis?: unknown;
  confirmation?: number;
  confirmedKey?: string;
  onGrant: SubmitGrant;
}) {
  const [fields, setFields] = useState(empty),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const mounted = useRef(true),
    last = useRef<{ key: string; signature: string } | undefined>(undefined),
    seen = useRef(confirmation);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (seen.current === confirmation) return;
    seen.current = confirmation;
    if (last.current?.key === confirmedKey && last.current?.signature === JSON.stringify(fields)) {
      setFields(empty());
      setError("");
    } else if (last.current?.key === confirmedKey)
      setError("原请求已确认；当前填写尚未提交，已保留。");
  }, [confirmation, confirmedKey, fields]);
  let input: Record<string, unknown> | undefined;
  try {
    input = independentGrant(staffID, customerID, target, basis, fields);
  } catch {}
  return (
    <form
      aria-label="独立授权"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!mounted.current || !input || busy) return;
        setBusy(true);
        setError("");

        try {
          const confirmed = await onGrant(customerID, input, (key) => {
            last.current = { key, signature: JSON.stringify(fields) };
          });
          if (!mounted.current) return;
          if (confirmed) {
            last.current = undefined;
            setFields(empty());
            setError("");
          } else setError("本次尚未确认，请保留填写并核对原请求的恢复状态。");
        } catch {
          if (mounted.current) setError("操作未获确认，请核对恢复状态。");
        } finally {
          if (mounted.current) setBusy(false);
        }
      }}
    >
      <h3>新增独立授权</h3>
      <p>
        {target.kind === "service-case" ? "服务单" : "咨询"} #{target.id} · 客户 #{customerID}
        。查看不包含报价确认。
      </p>
      <p>本次授权独立于CRM关系，解除关联不会自动收回。产品授权写入尚未开放。</p>
      <fieldset disabled={busy || !basis}>
        <label>
          本次授予能力
          <select
            aria-label="本次授予能力"
            value={fields.capability}
            onChange={(e) =>
              setFields({
                ...fields,
                capability: e.target.value,
                representative: false,
                evidence: "",
              })
            }
          >
            <option value="">请选择</option>
            <option value="view">仅查看此业务</option>
            {target.kind === "service-case" && (
              <option value="confirm-quote">确认本服务单报价（须已有查看）</option>
            )}
          </select>
        </label>
        {["reason", "evidence"].map((name) => (
          <label key={name}>
            {name === "reason"
              ? "独立授权原因"
              : fields.capability === "confirm-quote"
                ? "报价确认代表权限核验摘要"
                : "业务身份核验摘要"}
            <textarea
              aria-label={name === "reason" ? "独立授权原因" : "授权核验摘要"}
              required
              maxLength={4000}
              value={fields[name as "reason" | "evidence"]}
              onChange={(e) => setFields({ ...fields, [name]: e.target.value })}
            />
          </label>
        ))}
        <p>每项填写10至2000字摘要，不填写证件、病历或完整身份资料。</p>
        <label>
          <input
            name="independent"
            type="checkbox"
            checked={fields.independent}
            onChange={(e) => setFields({ ...fields, independent: e.target.checked })}
          />
          我确认本次为独立授权，解除CRM关联后仍保留
        </label>
        {fields.capability === "confirm-quote" && (
          <label>
            <input
              name="representative"
              type="checkbox"
              checked={fields.representative}
              onChange={(e) => setFields({ ...fields, representative: e.target.checked })}
            />
            已核对该联系人有权确认本服务单报价
          </label>
        )}
        {error && <p role="alert">{error}</p>}
        <button disabled={!input || busy}>提交独立授权</button>
      </fieldset>
    </form>
  );
}
