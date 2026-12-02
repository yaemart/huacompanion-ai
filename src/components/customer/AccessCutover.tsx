"use client";
import { useEffect, useRef, useState } from "react";
import type { CutoverPreview } from "../../server/customer/access-types";
import { parseCutoverPreview, cutoverViewCount } from "./cutover-preview";
import { validAccessEvidence } from "../../lib/customer-access";
const labels = {
  "inactive-account": "账户未启用或未验证",
  "invalid-source": "历史来源不完整或无效",
  capacity: "超出预检容量，须先人工处理",
  "track-conflict": "账户轨道已变化",
};
export default function AccessCutover({
  customerID,
  staffID,
  onExpired,
}: {
  customerID: number;
  staffID: number;
  onExpired: () => void;
}) {
  const binding = staffID + ":" + customerID;
  const [loaded, setLoaded] = useState<{ binding: string; preview: CutoverPreview }>(),
    [reason, setReason] = useState(""),
    [selected, setSelected] = useState<Record<number, string>>({}),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  const data = loaded?.binding === binding ? loaded.preview : undefined;
  useEffect(() => {
    const clear = () => {
      request.current?.abort();
      setLoaded(undefined);
      setReason("");
      setSelected({});
      setError("");
      setBusy(false);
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
  }, [binding]);
  async function preview() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setLoaded(undefined);
    setReason("");
    setSelected({});
    setError("");
    setBusy(true);
    try {
      const query = new URLSearchParams({
        resource: "cutover-preview",
        customerID: String(customerID),
        expectedActorID: String(staffID),
      });
      const r = await fetch("/api/customer/access?" + query, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (controller.signal.aborted) return;
      if (r.status === 401 || r.status === 403) {
        onExpired();
        return;
      }
      if (!r.ok) throw Error("转换预检暂不可用，请重新核验");
      const d = parseCutoverPreview(await r.json(), customerID);
      if (!d) throw Error("转换预检资料无效");
      if (!controller.signal.aborted) setLoaded({ binding, preview: d });
    } catch {
      if (!controller.signal.aborted) setError("转换预检暂不可用，请重新核验");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  const chosen = data?.cases.filter((id) => Object.hasOwn(selected, id)) ?? [];
  const complete =
    validAccessEvidence(reason) && chosen.every((id) => validAccessEvidence(selected[id]));
  return (
    <section aria-label="管理员转换预检" aria-busy={busy}>
      <h3>旧授权转换预检</h3>
      <p>
        客户 #{customerID}。旧授权按咨询覆盖现有及后续服务单；转换后只固定当前核对的查看来源，
        后续新单默认不继承，报价确认须逐单核验。
      </p>
      <p>共享消息无法逐咨询归属时保持不可用；转换不会补发历史通知。</p>
      <button type="button" disabled={busy} onClick={preview}>
        读取转换预检
      </button>
      {busy && <p role="status">正在预检…</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <>
          <p>
            预检列出旧关联 {data.links.length} 条、服务单 {data.cases.length} 个。
          </p>
          <p>待核对报价确认的服务单：{data.reviewCases.join("、") || "无"}。</p>
          {data.blocked.length > 0 && (
            <div role="alert">
              <p>存在阻断项，当前列表不能当作可转换的完整集合。</p>
              <ul>
                {data.blocked.map((b, i) => (
                  <li key={i}>
                    {labels[b.code] || "预检不可用"}
                    {b.referenceID !== null ? " #" + b.referenceID : ""}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <ul>
            {data.links.map((link) => (
              <li key={link.legacyLinkID}>
                旧关联 #{link.legacyLinkID} → 咨询 #{link.inquiryID}； 固定服务单：
                {link.caseIDs.join("、") || "无"}； 消息：
                {link.messageState === "available" ? "可按咨询读取" : "不可用"}
              </li>
            ))}
          </ul>
          {!data.blocked.length && (
            <fieldset>
              <legend>转换准备（仅本页内存）</legend>
              <label>
                转换准备原因
                <textarea
                  aria-label="转换准备原因"
                  value={reason}
                  maxLength={4000}
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
              {data.cases.map((id) => (
                <div key={id}>
                  <label>
                    <input
                      type="checkbox"
                      data-cutover-case={id}
                      checked={Object.hasOwn(selected, id)}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setSelected((current) => {
                          const next = { ...current };
                          if (checked) next[id] = "";
                          else delete next[id];
                          return next;
                        });
                      }}
                    />
                    服务单 #{id}：准备报价确认意向
                  </label>
                  {Object.hasOwn(selected, id) && (
                    <label>
                      服务单 #{id} 核验证据
                      <textarea
                        aria-label="服务单确认准备证据"
                        value={selected[id]}
                        maxLength={4000}
                        onChange={(e) => setSelected({ ...selected, [id]: e.target.value })}
                      />
                    </label>
                  )}
                </div>
              ))}
              <p>原因与已选服务单证据各需10至2000字；不填写证件原件或其他敏感材料。</p>
              <p>
                固定查看目标：{cutoverViewCount(data)}；明确确认意向：{chosen.length}； 其余待核：
                {data.cases.length - chosen.length}。
              </p>
              <p>
                确认意向服务单：{chosen.join("、") || "无"}； 待核服务单：
                {data.cases.filter((id) => !chosen.includes(id)).join("、") || "无"}。
              </p>
              <p>预检时间：{data.asOf}。</p>
              <p role="status">{complete ? "准备材料已齐备，尚未提交。" : "准备材料尚未齐备。"}</p>
              <p>
                本次仅准备；确认意向不等于已获确认权限；未执行转换。重新预检或离开页面会清空准备材料。
              </p>
            </fieldset>
          )}
          <p>本次预检不会授予报价确认，也不会执行转换。</p>
        </>
      )}
      <button type="button" disabled>
        应用转换（产品授权尚未开放）
      </button>
    </section>
  );
}
