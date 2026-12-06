"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { serviceProductMap } from "@/lib/catalog-pricing-options";
import type { VersionKind } from "@/lib/catalog-pricing";

type VersionRow = {
  id: number;
  revision: number;
  state: "draft" | "review" | "effective" | "retired";
  creatorID: number;
  validFrom: string | null;
  validUntil: string | null;
  productKey: string;
  actionCode: string;
  currency: string;
  unit: string;
  definition: Record<string, unknown>;
};

function statusLabel(row: VersionRow, now: number) {
  if (row.state === "draft") return "草稿";
  if (row.state === "review") return "待审核";
  if (row.state === "retired") return "退役历史";
  if (row.validFrom && Date.parse(row.validFrom) > now) return "未来生效版本（不代表可接单）";
  if (row.validUntil && Date.parse(row.validUntil) <= now) return "已过期历史";
  return "当前有效版本（不代表可接单）";
}

export default function VersionEditor({
  staffID,
  initialTeamID,
  administrator,
  observedAt,
}: {
  staffID: number;
  initialTeamID: number | undefined;
  administrator: boolean;
  observedAt: string;
}) {
  const [teamText, setTeamText] = useState(initialTeamID ? String(initialTeamID) : "");
  const [kind, setKind] = useState<VersionKind>("price");
  const [productKey, setProductKey] =
    useState<keyof typeof serviceProductMap>("sh-arrival-assistance");
  const [selectedDraft, setSelectedDraft] = useState<VersionRow>();
  const [rows, setRows] = useState<VersionRow[]>([]);
  const [page, setPage] = useState(1);
  const [pageInfo, setPageInfo] = useState({ totalDocs: 0, hasNextPage: false });
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [unknownRequest, setUnknownRequest] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const pendingBody = useRef<string | undefined>(undefined);
  const generation = useRef(0);
  const teamID = /^\d+$/.test(teamText) ? Number(teamText) : 0;

  useEffect(() => {
    const current = ++generation.current;
    setRows([]);
    setPageInfo({ totalDocs: 0, hasNextPage: false });
    setError("");
    if (!teamID || !Number.isSafeInteger(teamID)) return;
    const controller = new AbortController();
    void fetch(
      `/api/business/catalog-versions?expectedActorID=${staffID}&teamID=${teamID}&kind=${kind}&page=${page}&limit=20`,
      { cache: "no-store", signal: controller.signal },
    )
      .then(async (response) => {
        const body = await response.json();
        if (!response.ok) throw new Error(body.error || "目录版本读取失败");
        if (current === generation.current) {
          setRows(body.docs.map((row: VersionRow) => ({ ...row, ...row.definition })));
          setPageInfo({ totalDocs: body.totalDocs, hasNextPage: body.hasNextPage });
        }
      })
      .catch((cause: unknown) => {
        if (current === generation.current && !controller.signal.aborted)
          setError(cause instanceof Error ? cause.message : "目录版本读取失败");
      });
    return () => {
      controller.abort();
      generation.current += 1;
    };
  }, [kind, staffID, teamID, refresh, page]);

  async function sendRequest(body: string) {
    pendingBody.current ??= body;
    setBusy(true);
    setError("");
    try {
      const response = await fetch("/api/business/catalog-versions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: pendingBody.current,
        cache: "no-store",
      });
      const result = await response.json();
      if (response.status === 503 && result.error === "目录版本维护暂未开放") {
        pendingBody.current = undefined;
        setUnknownRequest(false);
        setError(result.error);
        return;
      }
      if (!response.ok && [400, 403, 404, 409, 413].includes(response.status)) {
        pendingBody.current = undefined;
        setUnknownRequest(false);
        setError(result.error || "目录版本操作未完成");
        return;
      }
      if (!response.ok) throw new Error(result.error || "目录版本操作结果未知");
      pendingBody.current = undefined;
      setUnknownRequest(false);
      setSelectedDraft(undefined);
      setRows([]);
      setRefresh((value) => value + 1);
    } catch (cause) {
      setUnknownRequest(true);
      setError(
        cause instanceof Error
          ? `${cause.message}。若结果未知，请保留当前页面并按原请求核对。`
          : "请求结果未知，请保留原请求核对。",
      );
    } finally {
      setBusy(false);
    }
  }

  async function createDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const selectedProduct = selectedDraft?.productKey ?? String(form.get("productKey"));
    const actionCode = selectedDraft?.actionCode ?? String(form.get("actionCode"));
    const currency = selectedDraft?.currency ?? String(form.get("currency"));
    const unit = selectedDraft?.unit ?? String(form.get("unit"));
    const text = (key: string) => String(form.get(key) ?? "").trim() || null;
    const number = (key: string) => {
      const value = String(form.get(key) ?? "").trim();
      return value ? Number(value) : null;
    };
    const common = {
      productKey: selectedProduct,
      actionCode,
      teamID,
      currency,
      unit,
      validFrom: text("validFrom"),
      validUntil: text("validUntil"),
    };
    const definition =
      kind === "price"
        ? {
            ...common,
            priceMode: text("priceMode"),
            baseMinor: number("baseMinor"),
            taxNote: text("taxNote"),
            priceConditions: text("priceConditions"),
            scopeSnapshot: {
              included: text("included"),
              excluded: text("excluded"),
              materialsPolicyRef: text("materialsPolicyRef"),
              responseWindow: text("responseWindow"),
              overage: text("overage"),
              deliverables: text("deliverables"),
            },
          }
        : {
            ...common,
            scopeRevision: text("scopeRevision"),
            fulfillment: text("fulfillment"),
            subjectType: text("subjectType"),
            subjectID: number("subjectID"),
            capabilityID: number("capabilityID"),
            labor: {
              presale: { minutes: number("presaleMinutes"), hourlyMinor: number("presaleRate") },
              preparation: {
                minutes: number("preparationMinutes"),
                hourlyMinor: number("preparationRate"),
              },
              "travel-wait": {
                minutes: number("travelWaitMinutes"),
                hourlyMinor: number("travelWaitRate"),
              },
              onsite: { minutes: number("onsiteMinutes"), hourlyMinor: number("onsiteRate") },
              aftercare: {
                minutes: number("aftercareMinutes"),
                hourlyMinor: number("aftercareRate"),
              },
            },
            expenses: Object.fromEntries(
              ["supplier", "transport", "acquisition", "other"].map((item) => [
                item,
                {
                  kind: text(`${item}Kind`) ?? "unknown",
                  minor: number(`${item}Minor`),
                  reason: text(`${item}Reason`),
                },
              ]),
            ),
          };
    const request = {
      expectedActorID: staffID,
      teamID,
      command: {
        kind,
        action: selectedDraft ? "revise-draft" : "create-draft",
        operationKey: crypto.randomUUID(),
        expectedRevision: selectedDraft?.revision ?? 0,
        ...(selectedDraft && { target: selectedDraft.id }),
        reason: text("reason"),
        draft: definition,
      },
    };
    await sendRequest(JSON.stringify(request));
  }

  async function transition(row: VersionRow, action: "submit" | "approve" | "reject" | "retire") {
    const reason = window.prompt(
      action === "approve"
        ? "填写可核实的批准依据或来源链接"
        : action === "retire"
          ? "填写退役原因"
          : action === "reject"
            ? "填写退回原因"
            : "填写送审说明",
    );
    if (!reason?.trim()) return;
    await sendRequest(
      JSON.stringify({
        expectedActorID: staffID,
        teamID,
        command: {
          kind,
          action,
          operationKey: crypto.randomUUID(),
          target: row.id,
          expectedRevision: row.revision,
          reason: reason.trim(),
        },
      }),
    );
  }

  const actionCodes = serviceProductMap[productKey].actions;

  return (
    <main className="section support-page">
      <h1>目录版本维护</h1>
      <p>价格与预计成本按版本保存。当前生效仅表示版本状态，不代表可接单、已收款或服务已落实。</p>
      <p>未经业务核实的价格、成本、资格和责任保持空白；请勿把演示资料作为正式依据。</p>
      {administrator ? (
        <label>
          团队 ID
          <input
            inputMode="numeric"
            value={teamText}
            disabled={busy || unknownRequest || !!selectedDraft}
            onChange={(event) => {
              setTeamText(event.target.value);
              setPage(1);
            }}
            aria-label="团队 ID"
          />
          <span>管理员须明确输入要维护的团队编号。</span>
        </label>
      ) : (
        <p>当前账号仅维护所属团队：{initialTeamID ?? "尚未分配团队"}</p>
      )}
      <label>
        版本类型
        <select
          value={kind}
          aria-label="版本类型"
          disabled={busy || unknownRequest || !!selectedDraft}
          onChange={(event) => {
            setKind(event.target.value as VersionKind);
            setPage(1);
          }}
        >
          <option value="price">服务价格</option>
          <option value="cost">预计成本（仅经理或管理员）</option>
        </select>
      </label>
      {!teamID && <p role="status">选择团队后加载版本。</p>}
      {error && <p role="alert">{error}</p>}
      {unknownRequest && pendingBody.current && (
        <button type="button" disabled={busy} onClick={() => sendRequest(pendingBody.current!)}>
          {busy ? "核对中…" : "按原操作键重试"}
        </button>
      )}
      <section aria-labelledby="versions-heading">
        <h2 id="versions-heading">版本记录</h2>
        {teamID && rows.length === 0 && !error && <p>没有目录版本，或正在读取。</p>}
        <ul>
          {rows.map((row) => (
            <li key={`${row.id}:${row.revision}`}>
              <strong>{statusLabel(row, Date.parse(observedAt))}</strong> · #{row.id} · 第{" "}
              {row.revision} 次修订 · {row.productKey} / {row.actionCode} · {row.currency} /{" "}
              {row.unit}
              <p>
                有效区间：{row.validFrom ?? "待定"} 至 {row.validUntil ?? "待定"}
              </p>
              {typeof row.definition.scopeRevision === "string" && (
                <p>
                  服务范围修订指纹：<code>{row.definition.scopeRevision}</code>
                </p>
              )}
              {row.state === "draft" && (
                <>
                  <button
                    type="button"
                    disabled={busy || unknownRequest}
                    onClick={() => {
                      setSelectedDraft(row);
                      setProductKey(row.productKey as keyof typeof serviceProductMap);
                    }}
                  >
                    编辑此草稿
                  </button>
                  <button
                    type="button"
                    disabled={busy || unknownRequest}
                    onClick={() => transition(row, "submit")}
                  >
                    送审核
                  </button>
                </>
              )}
              {row.state === "review" && (
                <>
                  {row.creatorID !== staffID && (
                    <button
                      type="button"
                      disabled={busy || unknownRequest}
                      onClick={() => transition(row, "approve")}
                    >
                      批准
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={busy || unknownRequest}
                    onClick={() => transition(row, "reject")}
                  >
                    退回草稿
                  </button>
                </>
              )}
              {row.state === "effective" && (
                <button
                  type="button"
                  disabled={busy || unknownRequest}
                  onClick={() => transition(row, "retire")}
                >
                  退役版本
                </button>
              )}
            </li>
          ))}
        </ul>
        {teamID > 0 && (
          <nav aria-label="目录版本分页">
            <button
              type="button"
              disabled={page <= 1 || busy || unknownRequest}
              onClick={() => setPage((value) => Math.max(1, value - 1))}
            >
              上一页
            </button>
            <span>
              第 {page} 页 · 共 {pageInfo.totalDocs} 条
            </span>
            <button
              type="button"
              disabled={!pageInfo.hasNextPage || busy || unknownRequest}
              onClick={() => setPage((value) => value + 1)}
            >
              下一页
            </button>
          </nav>
        )}
      </section>
      {teamID > 0 && (
        <form key={selectedDraft?.id ?? "new"} onSubmit={createDraft}>
          <h2>{selectedDraft ? `修订草稿 #${selectedDraft.id}` : "建立待核实草稿"}</h2>
          <p>仅填写已有业务决定及依据；缺资料时保留空白，完整校验通过后才能送审或批准。</p>
          <fieldset disabled={busy || unknownRequest}>
            <label>
              服务项
              <select
                name="productKey"
                required
                value={productKey}
                disabled={!!selectedDraft}
                onChange={(event) =>
                  setProductKey(event.target.value as keyof typeof serviceProductMap)
                }
              >
                {Object.keys(serviceProductMap).map((key) => (
                  <option key={key} value={key}>
                    {key}
                  </option>
                ))}
              </select>
            </label>
            <label>
              动作
              <select
                name="actionCode"
                required
                key={`${productKey}:${selectedDraft?.id ?? "new"}`}
                defaultValue={selectedDraft?.actionCode ?? actionCodes[0]}
                disabled={!!selectedDraft}
              >
                {actionCodes.map((action) => (
                  <option key={action} value={action}>
                    {action}
                  </option>
                ))}
              </select>
            </label>
            <label>
              币种
              <select
                name="currency"
                required
                defaultValue={String(selectedDraft?.definition.currency ?? "")}
                disabled={!!selectedDraft}
              >
                <option value="">请选择币种</option>
                <option value="CNY">CNY</option>
                <option value="USD">USD</option>
                <option value="EUR">EUR</option>
                <option value="GBP">GBP</option>
                <option value="AED">AED</option>
              </select>
            </label>
            <label>
              计价单位
              <select
                name="unit"
                required
                defaultValue={String(selectedDraft?.definition.unit ?? "")}
                disabled={!!selectedDraft}
              >
                <option value="">请选择计量单位</option>
                <option value="per-action">每项</option>
                <option value="per-hour">每小时</option>
              </select>
            </label>
            <label>
              有效起始时间（带时区）
              <input
                name="validFrom"
                defaultValue={String(selectedDraft?.definition.validFrom ?? "")}
              />
            </label>
            <label>
              有效结束时间（带时区）
              <input
                name="validUntil"
                defaultValue={String(selectedDraft?.definition.validUntil ?? "")}
              />
            </label>
            {kind === "price" ? (
              <>
                <label>
                  价格类型
                  <select
                    name="priceMode"
                    defaultValue={String(selectedDraft?.definition.priceMode ?? "")}
                  >
                    <option value="">待核实</option>
                    <option value="fixed">固定价</option>
                    <option value="from">起价</option>
                  </select>
                </label>
                <label>
                  金额（最小货币单位）
                  <input
                    type="number"
                    min="0"
                    name="baseMinor"
                    defaultValue={String(selectedDraft?.definition.baseMinor ?? "")}
                  />
                </label>
                <label>
                  税费说明
                  <input
                    name="taxNote"
                    defaultValue={String(selectedDraft?.definition.taxNote ?? "")}
                  />
                </label>
                <label>
                  价格条件
                  <textarea
                    name="priceConditions"
                    defaultValue={String(selectedDraft?.definition.priceConditions ?? "")}
                  />
                </label>
                {[
                  ["included", "包含"],
                  ["excluded", "不包含"],
                  ["materialsPolicyRef", "材料政策依据"],
                  ["responseWindow", "响应时间"],
                  ["overage", "超出范围处理"],
                  ["deliverables", "交付物"],
                ].map(([name, label]) => (
                  <label key={name}>
                    {label}
                    <textarea
                      name={name}
                      defaultValue={String(
                        (
                          selectedDraft?.definition.scopeSnapshot as Record<string, unknown> | null
                        )?.[name] ?? "",
                      )}
                    />
                  </label>
                ))}
              </>
            ) : (
              <>
                <label>
                  关联价格范围SHA-256指纹（可从对应价格版本复制）
                  <input
                    name="scopeRevision"
                    defaultValue={String(selectedDraft?.definition.scopeRevision ?? "")}
                    pattern="[a-f0-9]{64}"
                  />
                </label>
                <label>
                  履约方式
                  <select
                    name="fulfillment"
                    defaultValue={String(selectedDraft?.definition.fulfillment ?? "")}
                  >
                    <option value="">待核实</option>
                    <option value="direct">团队直接提供</option>
                    <option value="supplier">供应商提供</option>
                    <option value="professional-coordination">专业协调</option>
                  </select>
                </label>
                <label>
                  服务主体类型
                  <select
                    name="subjectType"
                    defaultValue={String(selectedDraft?.definition.subjectType ?? "")}
                  >
                    <option value="">待核实</option>
                    <option value="staff">员工</option>
                    <option value="provider">服务商</option>
                  </select>
                </label>
                <label>
                  服务主体ID
                  <input
                    type="number"
                    min="1"
                    name="subjectID"
                    defaultValue={String(selectedDraft?.definition.subjectID ?? "")}
                  />
                </label>
                <label>
                  当前资格记录ID
                  <input
                    type="number"
                    min="1"
                    name="capabilityID"
                    defaultValue={String(selectedDraft?.definition.capabilityID ?? "")}
                  />
                </label>
                {[
                  ["presale", "售前"],
                  ["preparation", "准备"],
                  ["travel-wait", "交通与等待"],
                  ["onsite", "现场"],
                  ["aftercare", "售后"],
                ].map(([phase, label]) => {
                  const labor = selectedDraft?.definition.labor as Record<
                    string,
                    { minutes: number | null; hourlyMinor: number | null }
                  > | null;
                  const current = labor?.[phase];
                  const prefix = phase === "travel-wait" ? "travelWait" : phase;
                  return (
                    <fieldset key={phase}>
                      <legend>{label}工时成本</legend>
                      <label>
                        分钟
                        <input
                          type="number"
                          min="0"
                          name={`${prefix}Minutes`}
                          defaultValue={current?.minutes ?? ""}
                        />
                      </label>
                      <label>
                        每小时金额（最小货币单位）
                        <input
                          type="number"
                          min="0"
                          name={`${prefix}Rate`}
                          defaultValue={current?.hourlyMinor ?? ""}
                        />
                      </label>
                    </fieldset>
                  );
                })}
                {[
                  ["supplier", "供应商"],
                  ["transport", "交通"],
                  ["acquisition", "获客"],
                  ["other", "其他"],
                ].map(([expense, label]) => {
                  const current = (
                    selectedDraft?.definition.expenses as Record<
                      string,
                      { kind: string; minor: number | null; reason: string | null }
                    > | null
                  )?.[expense];
                  return (
                    <fieldset key={expense}>
                      <legend>{label}费用</legend>
                      <label>
                        费用状态
                        <select name={`${expense}Kind`} defaultValue={current?.kind ?? "unknown"}>
                          <option value="unknown">待核实</option>
                          <option value="amount">填写金额</option>
                          <option value="included-in-supplier">含在供应商费用中</option>
                          <option value="not-applicable">不适用</option>
                        </select>
                      </label>
                      <label>
                        金额（最小货币单位）
                        <input
                          type="number"
                          min="0"
                          name={`${expense}Minor`}
                          defaultValue={current?.minor ?? ""}
                        />
                      </label>
                      <label>
                        说明/依据
                        <input name={`${expense}Reason`} defaultValue={current?.reason ?? ""} />
                      </label>
                    </fieldset>
                  );
                })}
              </>
            )}
            <label>
              本次修改说明
              <textarea name="reason" required defaultValue="" />
            </label>
          </fieldset>
          <button type="submit" disabled={busy || unknownRequest}>
            {busy ? "提交中…" : selectedDraft ? "保存草稿修订" : "建立待核实草稿"}
          </button>
          {selectedDraft && (
            <button
              type="button"
              disabled={busy || unknownRequest}
              onClick={() => setSelectedDraft(undefined)}
            >
              取消修订
            </button>
          )}
        </form>
      )}
    </main>
  );
}
