"use client";
import { useEffect, useRef, useState } from "react";
import type { AccessTarget } from "../../lib/customer-access";
import type { SubmitGrant } from "./grant-input";
import { crmSource, crmGrant } from "./crm-grant-input";
const empty = () => ({ source: "", capability: "", reason: "", evidence: "" });
export default function CrmGrant({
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
    [representative, setRepresentative] = useState(false),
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
  useEffect(() => {
    setAck("");
    setRepresentative(false);
  }, [basis]);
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
    setRepresentative(false);
  }, [confirmation, confirmedKey, fields]);
  let source: ReturnType<typeof crmSource>, input: ReturnType<typeof crmGrant> | undefined;
  try {
    source = crmSource(basis, target);
    input = crmGrant(staffID, customerID, target, basis, {
      ...fields,
      representative,
      acknowledged: true,
    });
  } catch {}
  const token = input ? JSON.stringify(input) : "";
  function edit(next: typeof fields) {
    setFields(next);
    setAck("");
    setRepresentative(false);
  }
  return (
    <form
      aria-label="CRM来源授权"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!mounted.current || busy || !input || !token || ack !== token) return;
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
            setAck("");
            setRepresentative(false);
            setError("");
          } else
            setError("尚未确认，请保留原请求；来源或版本冲突时重新核对授权，不能替换恢复正文。");
        } catch {
          if (mounted.current) setError("尚未确认，请核对原请求恢复状态。");
        } finally {
          if (mounted.current) setBusy(false);
        }
      }}
    >
      <h3>通过当前CRM关联授予</h3>
      <p>
        {target.kind === "inquiry" ? "咨询" : "服务单"} #{target.id} · 客户 #{customerID}
        。只授权当前业务，不是全部CRM客户业务。
      </p>
      <p>本来源依赖所选CRM关联及修订；解除该关联将回收本来源，其他独立来源仍可能支持外部访问。</p>
      {!source && (
        <p role="status">当前没有可用的精确CRM来源，请重新核对。不会自动改为独立授权。</p>
      )}
      <fieldset disabled={!source || !basis || busy}>
        <label>
          CRM来源
          <select
            aria-label="CRM来源"
            value={fields.source}
            onChange={(e) => edit({ ...fields, source: e.target.value })}
          >
            <option value="">请选择当前关联</option>
            {source && (
              <option value={source.linkID + ":" + source.linkRevision}>
                当前业务关联 #{source.linkID} · 修订 {source.linkRevision}
              </option>
            )}
          </select>
        </label>
        <label>
          本次CRM能力
          <select
            aria-label="本次CRM能力"
            value={fields.capability}
            onChange={(e) => edit({ ...fields, capability: e.target.value, evidence: "" })}
          >
            <option value="">请选择能力</option>
            <option value="view">仅查看此业务</option>
            {target.kind === "service-case" && (
              <option value="confirm-quote">确认本服务单报价（须已有查看）</option>
            )}
          </select>
        </label>
        {["reason", "evidence"].map((name) => (
          <label key={name}>
            {name === "reason"
              ? "CRM授权原因"
              : fields.capability === "confirm-quote"
                ? "报价确认代表权限核验摘要"
                : "业务身份核验摘要"}
            <textarea
              aria-label={name === "reason" ? "CRM授权原因" : "CRM核验摘要"}
              required
              maxLength={4000}
              value={fields[name as "reason" | "evidence"]}
              onChange={(e) => edit({ ...fields, [name]: e.target.value })}
            />
          </label>
        ))}
        <p>
          每项填写10至2000字摘要；原请求仅在本机会话暂存以便恢复，不填写证件、病历或完整身份资料。产品授权写入尚未开放。
        </p>
        {fields.capability === "confirm-quote" && (
          <label>
            <input
              type="checkbox"
              name="crmRepresentative"
              checked={representative}
              onChange={(e) => {
                setRepresentative(e.target.checked);
                setAck("");
              }}
            />
            已核对该联系人有权确认本服务单报价
          </label>
        )}
        <label>
          <input
            type="checkbox"
            name="crmAcknowledged"
            disabled={!input}
            checked={!!token && ack === token}
            onChange={(e) => setAck(e.target.checked ? token : "")}
          />
          我确认本次只依赖已选CRM关联；解除关联将回收本来源，其他来源可能保留访问
        </label>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy || !token || ack !== token}>提交CRM授权</button>
      </fieldset>
    </form>
  );
}
