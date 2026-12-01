"use client";
import { useEffect, useRef, useState } from "react";
import type { CutoverPreview } from "../../server/customer/access-types";
const labels = {
  "inactive-account": "账户未启用或未验证",
  "invalid-source": "历史来源不完整或无效",
  capacity: "超出预检容量，须先人工处理",
  "track-conflict": "账户轨道已变化",
};
const id = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 2147483647;
const ids = (v: unknown): v is number[] =>
  Array.isArray(v) && v.every(id) && new Set(v).size === v.length;
export default function AccessCutover({
  customerID,
  staffID,
  onExpired,
}: {
  customerID: number;
  staffID: number;
  onExpired: () => void;
}) {
  const [data, setData] = useState<CutoverPreview>(),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function preview() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setData(undefined);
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
      const d = await r.json();
      if (
        d.customerID !== customerID ||
        d.expectedTrack !== "legacy" ||
        !Array.isArray(d.links) ||
        !Array.isArray(d.cases) ||
        !Array.isArray(d.reviewCases) ||
        !Array.isArray(d.blocked) ||
        typeof d.baselineDigest !== "string" ||
        !/^[0-9a-f]{64}$/.test(d.baselineDigest) ||
        !ids(d.cases) ||
        !ids(d.reviewCases) ||
        !d.links.every(
          (link: CutoverPreview["links"][number]) =>
            link &&
            id(link.legacyLinkID) &&
            id(link.inquiryID) &&
            ids(link.caseIDs) &&
            ["available", "unavailable"].includes(link.messageState),
        ) ||
        !d.blocked.every(
          (block: CutoverPreview["blocked"][number]) =>
            block &&
            Object.hasOwn(labels, block.code) &&
            (block.referenceID === null || id(block.referenceID)),
        )
      )
        throw Error("转换预检资料无效");
      if (!controller.signal.aborted) setData(d);
    } catch {
      if (!controller.signal.aborted) setError("转换预检暂不可用，请重新核验");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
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
          <p>本次预检不会授予报价确认，也不会执行转换。</p>
        </>
      )}
      <button type="button" disabled>
        应用转换（产品授权尚未开放）
      </button>
    </section>
  );
}
