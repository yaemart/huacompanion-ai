"use client";
import { StaffDelivery, PendingDeliveries } from "./StaffDelivery";
import { staffDateTime, staffVersion } from "@/lib/staff-display";
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { MobileSaveBar, StaffEditorGroup } from "@/components/admin/StaffMobileEditor";
import { StaffActionButton } from "@/components/admin/StaffActionButton";
import { actionInProgress, quoteSendReason } from "@/lib/staff-action-reasons";
import { useUnsavedDraft } from "@/components/admin/useDraftProtection";
import { businessStages, stageLabels } from "../../lib/business";
import { useStaffQuotePanel } from "./quote-v3/useStaffQuotePanel";
import { FrozenQuoteDesk } from "./quote-v3/FrozenQuoteDesk";
import type { CopyWork } from "./quote-v3/copy-draft";
import QuoteReview from "./QuoteReview";
import { QuoteMarginAmounts } from "./QuoteMargin";
import BusinessAI from "./BusinessAI";
import CustomerLink from "../customer/CustomerLink";
import type { AccessTarget } from "../../lib/customer-access";
import { useAccessRecovery } from "../customer/useAccessRecovery";
import { fillQuoteTerms, type QuoteTemplate } from "../../lib/quote-templates";
import { serviceCategoryOptions } from "../../lib/routes";
import { quoteLocalTime, quoteTime } from "../../lib/quote-time";
import { randomClientID } from "../../lib/client-id";
import { QuoteLineParties, quotePartyInput, quotePartySummary } from "./QuoteLineParties";
import type { StaffQuote } from "../../server/business/service";
import {
  readStaffFormResponse,
  staffFieldIssue,
  staffFormMessage,
} from "../../lib/staff-form-feedback";
const actionFallback = "操作未得到确认，请保留当前填写并稍后重试。";
const loadFallback = "暂时无法打开服务单，请检查网络后重新打开。";
const draftLine = (label: string, clientKey: string) => ({
  clientKey,
  label,
  quantity: 1,
  unitMinor: 0,
});
const initialQuote = (clientKey = "initial") => ({
  title: "",
  scope: "",
  included: "",
  excluded: "",
  terms: "",
  currency: "CNY",
  expiresAt: "",
  lines: [draftLine("服务费用", clientKey)],
});
type DraftSource = Parameters<React.ComponentProps<typeof BusinessAI>["onCopy"]>[0];
type DraftOrigin = {
  kind: "quote" | "task";
  id: number;
  updatedAt: string;
  ai: boolean;
  editorKey: string;
};
function CaseWorkArea({
  children,
  grantLocked,
  quoteEnabled,
  quoteLocked,
}: {
  children: ReactNode;
  grantLocked: boolean;
  quoteEnabled: boolean;
  quoteLocked: boolean;
}) {
  return (
    <section className="support-panel" inert={grantLocked}>
      {quoteEnabled ? (
        <fieldset className="quote-recovery-controls" disabled={quoteLocked}>
          {children}
        </fieldset>
      ) : (
        children
      )}
    </section>
  );
}
export default function BusinessDesk({
  deliveryEnabled = false,
  quoteRecoveryEnabled = false,
  initialCaseID,
  initialAccessKind = "service-case",
  initialRecoveryInquiryID,
  staffID,
  administrator,
}: {
  deliveryEnabled?: boolean;
  quoteRecoveryEnabled?: boolean;
  initialCaseID?: number;
  initialAccessKind?: "inquiry" | "service-case";
  initialRecoveryInquiryID?: number;
  staffID: number;
  administrator: boolean;
}) {
  const [data, setData] = useState<any>({ inquiries: [], cases: [] }),
    [id, setId] = useState<number | undefined>(initialCaseID),
    [view, setView] = useState<any>(),
    [error, setError] = useState(""),
    [errorAt, setErrorAt] = useState<"case" | "draft" | number>(),
    [busy, setBusy] = useState(false),
    [inquiry, setInquiry] = useState(""),
    [title, setTitle] = useState(""),
    [quote, setQuote] = useState(initialQuote),
    [source, setSource] = useState<DraftOrigin>(),
    [templateCategory, setTemplateCategory] = useState(""),
    [stage, setStage] = useState("discovery"),
    [reason, setReason] = useState(""),
    [summary, setSummary] = useState(""),
    [at, setAt] = useState(""),
    [arrangement, setArrangement] = useState(""),
    [internal, setInternal] = useState(""),
    [provider, setProvider] = useState(""),
    [confirmed, setConfirmed] = useState(false);
  const [accessKind, setAccessKind] = useState(initialAccessKind);
  const [recoveryInquiryID, setRecoveryInquiryID] = useState<number | undefined>(
    initialAccessKind === "inquiry" ? initialRecoveryInquiryID : undefined,
  );
  const accessTarget: AccessTarget | undefined =
    accessKind === "inquiry" && recoveryInquiryID
      ? { kind: "inquiry", id: recoveryInquiryID }
      : accessKind === "inquiry"
        ? view?.case?.id === id && view?.inquiry?.id
          ? { kind: "inquiry", id: Number(view.inquiry.id) }
          : undefined
        : id
          ? { kind: "service-case", id }
          : undefined;
  const [accessExpired, setAccessExpired] = useState(false);
  const [copyWork, setCopyWork] = useState<CopyWork | null>(null);
  const expireAccess = useCallback(() => {
    setCopyWork(null);
    setAccessExpired(true);
  }, []);
  const recovery = useAccessRecovery(staffID, accessTarget, expireAccess, busy);
  const [withdrawnView, setWithdrawnView] = useState<object>();
  if (recovery.targetUnavailable && withdrawnView !== view) setWithdrawnView(view);
  const c = recovery.targetUnavailable || withdrawnView === view ? undefined : view?.case;
  const quotePanel = useStaffQuotePanel(
    quoteRecoveryEnabled && !accessExpired,
    staffID,
    id,
    c && c.id === id ? view.inquiry?.team : undefined,
    recovery,
  );
  const beginWrite = () => (quotePanel.canWrite() ? recovery.acquire() : undefined);
  const startGrant: typeof recovery.start = (...args) =>
    quotePanel.canWrite() ? recovery.start(...args) : Promise.resolve(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if ((id || recoveryInquiryID) && accessKind === "inquiry")
      url.searchParams.set("access", "inquiry");
    else url.searchParams.delete("access");
    if (accessKind === "inquiry" && recoveryInquiryID)
      url.searchParams.set("recoverInquiry", String(recoveryInquiryID));
    else url.searchParams.delete("recoverInquiry");
    window.history.replaceState(null, "", url);
  }, [id, accessKind, recoveryInquiryID]);
  const retry = useRef<{ signature: string; key: string; revision?: number } | null>(null);
  const quoteEditor = useRef<HTMLDetailsElement>(null);
  const quoteTitle = useRef<HTMLTextAreaElement>(null);
  const quoteBaseline = useRef(quote);
  const [quoteFieldsChanged, setQuoteFieldsChanged] = useState(false);
  const quoteDirty = quote !== quoteBaseline.current || quoteFieldsChanged || !!source;
  const caseDirty = !id && !!(inquiry || title);
  const { confirmDiscard } = useUnsavedDraft(quoteDirty || caseDirty || !!copyWork);
  function resetQuote() {
    const clean = initialQuote(randomClientID());
    quoteBaseline.current = clean;
    setQuote(clean);
    setSource(undefined);
    setQuoteFieldsChanged(false);
  }
  function copyQuote(original: DraftSource, origin: Omit<DraftOrigin, "editorKey">) {
    if (busy || accessExpired || !quotePanel.canWrite() || !recovery.canWrite()) return;
    if (quoteDirty && !window.confirm("替换当前未保存的报价内容？")) return;
    setError("");
    const { title, scope, included, excluded, terms, currency, expiresAt, lines } = original;
    setQuote({
      ...{ title, scope, included, excluded, terms, currency },
      expiresAt: quoteLocalTime(expiresAt),
      lines: lines.map(({ label, quantity, unitMinor }) => ({
        label,
        quantity,
        unitMinor,
        clientKey: randomClientID(),
      })),
    });
    setSource({ ...origin, editorKey: randomClientID() });
    if (quoteEditor.current) quoteEditor.current.open = true;
  }
  useEffect(() => {
    if (source) quoteTitle.current?.focus();
  }, [source]);
  async function read(target?: number) {
    const r = await fetch("/api/business" + (target ? "?id=" + target : ""), { cache: "no-store" });
    return readStaffFormResponse<typeof data>(r, loadFallback);
  }
  async function refresh(target = id) {
    setData(await read());
    if (target) {
      const v = await read(target);
      setView(v);
      setSummary(v.case.customerSummary || "");
    }
  }
  useEffect(() => {
    const url = new URL(window.location.href);
    if (id) url.searchParams.set("id", String(id));
    else url.searchParams.delete("id");
    window.history.replaceState(null, "", url);
    let live = true;
    void (async () => {
      try {
        const d = await read();
        if (live) setData(d);
        if (id) {
          const v = await read(id);
          if (live) {
            setView(v);
            setSummary(v.case.customerSummary || "");
            setAt(v.case.scheduledAt?.slice(0, 16) || "");
            setArrangement(v.case.publicArrangement || "");
            setInternal(v.case.internalArrangement || "");
            setProvider(String(v.case.provider || ""));
            setConfirmed(false);
          }
        }
      } catch (e) {
        if (live) {
          setErrorAt(undefined);
          setError(staffFormMessage(e, loadFallback));
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [id]);
  function invalid(event: FormEvent<HTMLFormElement>, target: "case" | "draft") {
    event.preventDefault();
    const field = event.currentTarget.querySelector<
      HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement
    >("input:invalid, select:invalid, textarea:invalid");
    if (!field || field !== event.target) return;
    setErrorAt(target);
    const number = field instanceof HTMLInputElement ? field : { min: "", max: "", step: "" };
    setError(
      staffFieldIssue(
        field.dataset.fieldLabel || "标为必填的项目",
        field.validity,
        number.min,
        number.max,
        number.step,
      ),
    );
    field.focus();
  }
  async function act(action: string, extra: any = {}) {
    if (busy || accessExpired) return false;
    const release = beginWrite();
    if (!release) return false;
    setBusy(true);
    setError("");
    setErrorAt(
      action === "create"
        ? "case"
        : action === "quote"
          ? "draft"
          : typeof extra.quote === "number"
            ? extra.quote
            : undefined,
    );
    const input = { action, ...(id ? { id, revision: view?.case.revision } : {}), ...extra };
    const signature = JSON.stringify({ ...input, revision: undefined });
    if (retry.current?.signature !== signature)
      retry.current = { signature, key: crypto.randomUUID(), revision: input.revision };
    try {
      const r = await fetch("/api/business", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...input,
          revision: retry.current.revision,
          key: retry.current.key,
        }),
      });
      if (r.status === 401 || r.status === 403) {
        recovery.deny();
        return false;
      }
      if (!r.ok && r.status < 500) retry.current = null;
      const j = await readStaffFormResponse<{ case: number }>(r, actionFallback);
      if (!Number.isSafeInteger(j.case) || j.case < 1) throw Error(actionFallback);
      if (action === "create") {
        setId(j.case);
        setInquiry("");
        setTitle("");
      }
      await refresh(j.case);
      retry.current = null;
      return true;
    } catch (e) {
      setError(staffFormMessage(e, actionFallback));
      await refresh().catch(() => {});
      return false;
    } finally {
      release();
      setBusy(false);
    }
  }
  const errorIsInline =
    (errorAt === "case" && !id) ||
    (errorAt === "draft" && c?.id === id) ||
    (typeof errorAt === "number" && view?.quotes.some((quote: StaffQuote) => quote.id === errorAt));
  useEffect(() => {
    if (c && window.location.hash.startsWith("#quote-"))
      document.getElementById(window.location.hash.slice(1))?.focus();
  }, [c?.id]);
  const customerCenter = view?.features?.customerCenter === true;
  const templates: QuoteTemplate[] = view?.quoteTemplates ?? [];
  const template = templates.find(({ category }) => category === templateCategory);
  if (accessExpired)
    return (
      <main>
        <p role="alert">登录身份已失效，原页面资料已清除。请刷新后重新登录。</p>
      </main>
    );
  if (
    view?.features?.paymentPlan === true ||
    view?.quotes.some((q: StaffQuote) => q.lineFormat === 3)
  )
    return (
      <main className="section support-page">
        {c && c.id === id && recovery.targetVisible ? (
          <>
            {deliveryEnabled && (
              <StaffDelivery
                key={"delivery:" + staffID + ":" + c.id}
                staffID={staffID}
                caseID={c.id}
              />
            )}
            <FrozenQuoteDesk
              key={staffID + ":" + c.id}
              caseID={c.id}
              staffID={staffID}
              teamID={view.inquiry?.team}
              onDenied={recovery.denyStaff}
              onUnavailable={recovery.unavailable}
              copy={
                quoteRecoveryEnabled
                  ? {
                      submit: quotePanel.submit,
                      work: copyWork,
                      setWork: setCopyWork,
                      locked: quotePanel.locked || recovery.locked,
                    }
                  : undefined
              }
            />
          </>
        ) : (
          <p role="alert">请先核验当前员工身份与服务单，再查看冻结报价。</p>
        )}
        <a
          href="/business-center"
          onClick={(e) => {
            if (!recovery.canNavigate() || !confirmDiscard()) e.preventDefault();
          }}
        >
          返回服务单列表
        </a>
        {quotePanel.panel}
        {recovery.panel}
        {c?.id === id && customerCenter && accessTarget && !recoveryInquiryID && (
          <CustomerLink
            inquiryID={view.inquiry.id}
            target={accessTarget}
            staffID={staffID}
            administrator={administrator}
            writeLocked={quotePanel.locked}
            onDenied={recovery.deny}
            beginWrite={beginWrite}
            onGrant={startGrant}
            onUnavailable={recovery.unavailable}
            confirmation={recovery.confirmation}
            confirmedKey={recovery.confirmedKey}
          />
        )}
      </main>
    );

  return (
    <main className="section support-page">
      <p>
        <a href="/admin">管理后台</a> · <a href="/workflow-center">通知与待办</a> ·{" "}
        <a href="/business-center/catalog-pricing">目录版本维护</a> ·{" "}
        <a href="/support-center">客服工作台</a>
      </p>
      <h1>方案报价与服务履约</h1>
      <p>
        {customerCenter && "客户可在客户中心查看已发出的报价。"}
        发送记录不代表邮件已送达。客户确认不代表预约、付款或资源已落实。
      </p>
      {error && !errorIsInline && <p role="alert">{error}</p>}
      {quotePanel.panel}
      {recovery.panel}
      <div className="support-grid">
        <aside className="support-panel">
          <h2>权限内服务单</h2>
          {deliveryEnabled && (
            <PendingDeliveries
              staffID={staffID}
              key={staffID}
              navigate={() => recovery.canNavigate() && confirmDiscard()}
            />
          )}
          <button
            disabled={busy}
            onClick={() => {
              if (!id || !confirmDiscard()) return;
              setRecoveryInquiryID(undefined);
              setAccessKind("service-case");
              setId(undefined);
              setView(undefined);
              resetQuote();
              setTemplateCategory("");
              setError("");
            }}
          >
            新建服务单
          </button>
          <ul>
            {data.cases.map((x: any) => (
              <li key={x.id}>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (x.id === id || !confirmDiscard()) return;
                    setView(undefined);
                    setRecoveryInquiryID(undefined);
                    setAccessKind("service-case");
                    setId(x.id);
                    setInquiry("");
                    setTitle("");
                    resetQuote();
                    setTemplateCategory("");
                    setError("");
                  }}
                >
                  #{x.id} {x.title} · {stageLabels[x.stage]}
                </button>
              </li>
            ))}
          </ul>
          <p>展示最近200个权限内咨询关联服务单。</p>
          {customerCenter && view?.case?.id === id && (
            <nav aria-label="授权目标">
              <p>咨询查看不包含服务单或报价确认。切换目标后须重新核验客户。</p>
              {(["service-case", "inquiry"] as const).map((kind) => (
                <button
                  key={kind}
                  type="button"
                  disabled={busy || recovery.busy}
                  aria-pressed={accessKind === kind && !recoveryInquiryID}
                  onClick={() => {
                    if (!recovery.canNavigate()) return;
                    if ((accessKind !== kind || recoveryInquiryID) && confirmDiscard()) {
                      setRecoveryInquiryID(undefined);
                      setAccessKind(kind);
                    }
                  }}
                >
                  {kind === "inquiry" ? "咨询授权" : "服务单授权"}
                </button>
              ))}
            </nav>
          )}
          {recovery.originalTarget &&
            (accessTarget?.kind !== recovery.originalTarget.kind ||
              accessTarget?.id !== recovery.originalTarget.id) && (
              <button
                type="button"
                disabled={busy || recovery.busy}
                onClick={() => {
                  if (!recovery.canNavigate()) return;
                  const original = recovery.originalTarget!;
                  if (original.kind === "service-case" && original.id !== id) {
                    if (!confirmDiscard()) return;
                    setView(undefined);
                    setId(original.id);
                    resetQuote();
                  }
                  setRecoveryInquiryID(original.kind === "inquiry" ? original.id : undefined);
                  setAccessKind(original.kind);
                }}
              >
                {recovery.originalTarget.kind === "inquiry" ? "返回原咨询核对" : "返回原服务单核对"}
              </button>
            )}
        </aside>
        <CaseWorkArea
          grantLocked={recovery.locked}
          quoteEnabled={quoteRecoveryEnabled}
          quoteLocked={quotePanel.locked}
        >
          {!id ? (
            <form
              onInvalid={(event) => invalid(event, "case")}
              onSubmit={(e) => {
                e.preventDefault();
                void act("create", { inquiry: Number(inquiry), title });
              }}
            >
              <h2>从咨询创建服务单</h2>
              <label>
                咨询
                <select
                  data-field-label="咨询"
                  required
                  value={inquiry}
                  onChange={(e) => setInquiry(e.target.value)}
                >
                  <option value="">请选择</option>
                  {data.inquiries.map((q: any) => (
                    <option key={q.id} value={q.id}>
                      {q.reference} · {q.name}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                服务单名称
                <input
                  required
                  data-field-label="服务单名称"
                  maxLength={200}
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                />
              </label>
              {error && errorAt === "case" && <p role="alert">{error}</p>}
              <button disabled={busy}>创建服务单</button>
            </form>
          ) : c && c.id === id ? (
            <>
              <h2>
                #{id} {c.title}
              </h2>
              <p>
                <a href={`/admin/collections/inquiries/${view.inquiry.id}`}>
                  {view.inquiry.reference}
                </a>{" "}
                · {stageLabels[c.stage]} · {staffVersion(c.revision)}
              </p>
              <p>
                <a href={`/performance-center?source=case&record=${c.id}`}>登记服务投诉</a>
              </p>
              {customerCenter && accessTarget && !recoveryInquiryID && (
                <CustomerLink
                  key={[staffID, c.id, view.inquiry.id, accessTarget.kind, accessTarget.id].join(
                    ":",
                  )}
                  inquiryID={view.inquiry.id}
                  target={accessTarget}
                  staffID={staffID}
                  administrator={administrator}
                  onDenied={recovery.deny}
                  beginWrite={beginWrite}
                  onGrant={startGrant}
                  onUnavailable={recovery.unavailable}
                  confirmation={recovery.confirmation}
                  confirmedKey={recovery.confirmedKey}
                />
              )}
              <BusinessAI
                key={id}
                id={id}
                revision={c.revision}
                onCopy={(draft, task) => copyQuote(draft, { kind: "task", ...task, ai: true })}
                onChange={() => refresh(id)}
                beginWrite={beginWrite}
                onRejected={recovery.denyStaff}
              />
              {customerCenter && (
                <details>
                  <summary>客户可见进度说明</summary>
                  <textarea
                    aria-label="客户进度说明"
                    maxLength={4000}
                    value={summary}
                    onChange={(e) => setSummary(e.target.value)}
                  />
                  <button
                    disabled={busy}
                    onClick={() => act("summary", { customerSummary: summary })}
                  >
                    保存说明
                  </button>
                </details>
              )}
              <fieldset disabled={busy}>
                <legend>处理阶段</legend>
                <select
                  aria-label="目标阶段"
                  value={stage}
                  onChange={(e) => setStage(e.target.value)}
                >
                  {businessStages
                    .filter((s) => !["received", "awaiting-confirmation", "accepted"].includes(s))
                    .map((s) => (
                      <option key={s} value={s}>
                        {stageLabels[s]}
                      </option>
                    ))}
                </select>
                <label>
                  原因／完成说明
                  <input
                    maxLength={2000}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </label>
                <button disabled={!reason.trim()} onClick={() => act("stage", { stage, reason })}>
                  更新阶段
                </button>
                <p>发出报价后进入待客户确认。客户确认后，才能落实服务安排。</p>
              </fieldset>
              <h3>方案与报价版本</h3>
              {view.quotes.map((q: StaffQuote) => (
                <article key={q.id} id={`quote-${q.id}`} tabIndex={-1} className="support-message">
                  <strong>
                    {staffVersion(q.revision)} · {q.title} ·{" "}
                    {
                      (
                        {
                          draft: "草稿",
                          sent: "待客户确认",
                          accepted: "客户已确认",
                          superseded: "被新版替代",
                          withdrawn: "已撤回",
                        } as const
                      )[q.status]
                    }
                  </strong>
                  <p>{q.scope}</p>
                  <p>
                    包含：{q.included}
                    <br />
                    不包含：{q.excluded}
                    <br />
                    变更规则：{q.terms}
                  </p>
                  <ul>
                    {q.lines.map((l, i) => (
                      <li key={l.lineId ?? i}>
                        {l.label} × {l.quantity}：{(l.unitMinor / 100).toFixed(2)} {q.currency}
                        {l.lineId && <p>{quotePartySummary(l)}</p>}
                        {q.margin && (
                          <QuoteMarginAmounts
                            amounts={q.margin.lines[i]}
                            currency={q.currency}
                            costLabel="本项成本合计"
                            missingCost={
                              q.lineFormat !== 2 && q.internalCostMinor != null
                                ? "尚未分摊"
                                : "待补成本"
                            }
                          />
                        )}
                        {!q.review.needsResubmission &&
                          (q.sentAt ||
                            q.reviewStatus === "pending" ||
                            q.reviewStatus === "approved") &&
                          (l.collectionNotice || l.customerNotice) && (
                            <p className="quote-notice">
                              客户版说明：{l.collectionNotice || l.customerNotice}
                            </p>
                          )}
                      </li>
                    ))}
                  </ul>
                  {q.lineFormat !== 2 && <p>此版本未记录费用项主体。</p>}
                  <p>
                    合计 {(q.totalMinor / 100).toFixed(2)} {q.currency} · 有效至{" "}
                    {staffDateTime(new Date(quoteTime(q.expiresAt)))}（北京时间）
                  </p>
                  {q.margin && (
                    <section aria-label="整单毛利（内部）">
                      <strong>整单毛利（内部）</strong>
                      <QuoteMarginAmounts
                        amounts={q.margin.total}
                        currency={q.currency}
                        costLabel={q.lineFormat === 2 ? "成本合计" : "原总成本"}
                        missingCost="待补成本"
                      />
                      {q.margin.total.costMinor === null && <p>成本不完整，暂不计算整单毛利。</p>}
                      {q.lineFormat !== 2 && q.internalCostMinor != null && (
                        <p>历史成本尚未分摊到费用项。</p>
                      )}
                    </section>
                  )}
                  <QuoteReview key={q.updatedAt} quote={q} busy={busy} act={act} />
                  {error && errorAt === q.id && <p role="alert">{error}</p>}
                  {(q.status === "draft" || q.aiTask || q.sentAt) && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() =>
                        copyQuote(q, {
                          kind: "quote",
                          id: q.id,
                          updatedAt: q.updatedAt,
                          ai: !!q.aiTask,
                        })
                      }
                    >
                      以新格式另存一版
                    </button>
                  )}
                  {q.status === "draft" && q.lineFormat === 2 && (
                    <StaffActionButton
                      reason={quoteSendReason(busy, q.review.state, q.review.needsResubmission)}
                      onClick={() => act("send", { quote: q.id })}
                    >
                      发出此版本
                    </StaffActionButton>
                  )}
                  {["draft", "sent"].includes(q.status) && (
                    <StaffActionButton
                      reason={
                        busy
                          ? actionInProgress
                          : !reason.trim()
                            ? "请在上方「处理阶段」填写原因／完成说明。"
                            : undefined
                      }
                      onClick={() => act("withdraw", { quote: q.id, reason })}
                    >
                      按上述原因撤回
                    </StaffActionButton>
                  )}
                </article>
              ))}
              <details ref={quoteEditor}>
                <summary>新建报价版本</summary>
                {quoteDirty && <p role="status">本次填写尚未保存。请保存报价草稿后再离开。</p>}
                <form
                  key={source?.editorKey ?? "new"}
                  onInvalid={(event) => invalid(event, "draft")}
                  onChangeCapture={(event) => {
                    if (
                      event.target instanceof HTMLElement &&
                      event.target.dataset.templateSelector !== "true"
                    )
                      setQuoteFieldsChanged(true);
                  }}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const form = new FormData(e.currentTarget);
                    if (
                      await act("quote", {
                        ...(source && {
                          [source.kind === "quote" ? "baseQuote" : "sourceTask"]: source.id,
                          sourceUpdatedAt: source.updatedAt,
                        }),
                        ...(source?.ai && { checked: form.has("checked-ai-source") }),
                        quote: {
                          ...quote,
                          expiresAt: form.get("expiresAt"),
                          ...quotePartyInput(form, quote.lines, view.canCost),
                        },
                      })
                    ) {
                      resetQuote();
                    }
                  }}
                >
                  <fieldset disabled={busy}>
                    <StaffEditorGroup title="方案与条款" mobileHeading>
                      {source && (
                        <p>
                          已带入来源的费用与条款。请逐项选择实际服务方并核对有效期。
                          <button
                            type="button"
                            onClick={() => {
                              if (confirmDiscard()) resetQuote();
                            }}
                          >
                            退出另存
                          </button>
                        </p>
                      )}
                      {templates.length > 0 && (
                        <div>
                          <label>
                            按服务类型选模板
                            <select
                              data-template-selector="true"
                              value={template ? templateCategory : ""}
                              onChange={(e) => setTemplateCategory(e.target.value)}
                            >
                              <option value="">请选择</option>
                              {templates.map(({ category }) => (
                                <option key={category} value={category}>
                                  {
                                    serviceCategoryOptions.find((item) => item.value === category)
                                      ?.label
                                  }
                                </option>
                              ))}
                            </select>
                          </label>
                          <button
                            type="button"
                            disabled={!template}
                            onClick={() =>
                              template && setQuote((draft) => fillQuoteTerms(draft, template))
                            }
                          >
                            填入模板
                          </button>
                          <p>只填空白的包含、不包含和变更与取消规则，已有文字保留。</p>
                        </div>
                      )}
                      {[
                        ["title", "方案名称"],
                        ["scope", "服务范围"],
                        ["included", "包含项目"],
                        ["excluded", "不包含项目"],
                        ["terms", "变更与取消规则"],
                      ].map(([k, l]) => (
                        <label key={k}>
                          {l}
                          <textarea
                            required
                            ref={k === "title" ? quoteTitle : undefined}
                            data-field-label={l}
                            maxLength={k === "title" ? 200 : 4000}
                            value={(quote as any)[k]}
                            onChange={(e) => setQuote({ ...quote, [k]: e.target.value })}
                          />
                        </label>
                      ))}
                    </StaffEditorGroup>
                    <StaffEditorGroup title="币种与有效期" mobileHeading>
                      <label>
                        币种
                        <select
                          value={quote.currency}
                          onChange={(e) => setQuote({ ...quote, currency: e.target.value })}
                        >
                          {["CNY", "USD", "EUR", "GBP", "AED"].map((v) => (
                            <option key={v}>{v}</option>
                          ))}
                        </select>
                      </label>
                      <label>
                        有效期（北京时间）
                        <input
                          type="datetime-local"
                          name="expiresAt"
                          data-field-label="有效期（北京时间）"
                          required
                          value={quote.expiresAt}
                          onChange={(e) => setQuote({ ...quote, expiresAt: e.target.value })}
                        />
                      </label>
                    </StaffEditorGroup>
                    <StaffEditorGroup title="费用与主体" mobileHeading>
                      {quote.lines.map((l, i) => (
                        <fieldset key={l.clientKey}>
                          <legend>费用 {i + 1}</legend>
                          <label>
                            费用名称
                            <input
                              required
                              data-field-label={`第 ${i + 1} 项费用的名称`}
                              value={l.label}
                              onChange={(e) =>
                                setQuote({
                                  ...quote,
                                  lines: quote.lines.map((x, j) =>
                                    j === i ? { ...x, label: e.target.value } : x,
                                  ),
                                })
                              }
                            />
                          </label>
                          <label>
                            数量
                            <input
                              type="number"
                              min={1}
                              max={10000}
                              data-field-label={`第 ${i + 1} 项费用的数量`}
                              required
                              value={l.quantity}
                              onChange={(e) =>
                                setQuote({
                                  ...quote,
                                  lines: quote.lines.map((x, j) =>
                                    j === i ? { ...x, quantity: Number(e.target.value) } : x,
                                  ),
                                })
                              }
                            />
                          </label>
                          <label>
                            单价
                            <input
                              type="number"
                              min={0}
                              step="0.01"
                              data-field-label={`第 ${i + 1} 项费用的单价`}
                              required
                              value={l.unitMinor / 100}
                              onChange={(e) =>
                                setQuote({
                                  ...quote,
                                  lines: quote.lines.map((x, j) =>
                                    j === i
                                      ? {
                                          ...x,
                                          unitMinor: Math.round(Number(e.target.value) * 100),
                                        }
                                      : x,
                                  ),
                                })
                              }
                            />
                          </label>
                          <QuoteLineParties
                            index={i}
                            options={view.quoteLineOptions}
                            canCost={view.canCost}
                            requireParty={!!source}
                          />
                          {quote.lines.length > 1 && (
                            <button
                              type="button"
                              onClick={() =>
                                setQuote({ ...quote, lines: quote.lines.filter((_, j) => j !== i) })
                              }
                            >
                              移除该费用
                            </button>
                          )}
                        </fieldset>
                      ))}
                      <button
                        type="button"
                        disabled={quote.lines.length >= 30}
                        onClick={() =>
                          setQuote({
                            ...quote,
                            lines: [...quote.lines, draftLine("", randomClientID())],
                          })
                        }
                      >
                        增加费用项
                      </button>
                    </StaffEditorGroup>
                    {source?.ai && (
                      <label>
                        <input
                          type="checkbox"
                          name="checked-ai-source"
                          data-field-label="AI 草稿核对确认"
                          required
                        />
                        已逐项核对 AI 草稿的事实、费用、规则和待核实事项
                      </label>
                    )}
                    <MobileSaveBar>
                      {error && errorAt === "draft" && <p role="alert">{error}</p>}
                      <button type="submit">保存新版本草稿</button>
                    </MobileSaveBar>
                  </fieldset>
                </form>
              </details>
              <details>
                <summary>落实服务安排</summary>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void act("arrange", {
                      scheduledAt: new Date(at + "Z").toISOString(),
                      publicArrangement: arrangement,
                      internalArrangement: internal,
                      provider: provider ? Number(provider) : undefined,
                      resourceConfirmed: confirmed,
                    });
                  }}
                >
                  <fieldset disabled={busy}>
                    <label>
                      服务时间（UTC）
                      <input
                        type="datetime-local"
                        value={at}
                        required
                        onChange={(e) => setAt(e.target.value)}
                      />
                    </label>
                    <label>
                      对客安排
                      <textarea
                        required
                        maxLength={4000}
                        value={arrangement}
                        onChange={(e) => setArrangement(e.target.value)}
                      />
                    </label>
                    <label>
                      内部交接（客户不可见）
                      <textarea
                        maxLength={4000}
                        value={internal}
                        onChange={(e) => setInternal(e.target.value)}
                      />
                    </label>
                    <label>
                      履约服务商后台编号（华伴自营可留空）
                      <input
                        type="number"
                        min={1}
                        value={provider}
                        onChange={(e) => setProvider(e.target.value)}
                      />
                    </label>
                    <label>
                      <input
                        type="checkbox"
                        required
                        checked={confirmed}
                        onChange={(e) => setConfirmed(e.target.checked)}
                      />
                      已实际核实人员／服务商与档期
                    </label>
                    <button>保存安排</button>
                  </fieldset>
                </form>
              </details>
              <details>
                <summary>操作记录</summary>
                <ul>
                  {view.events.map((v: any) => (
                    <li key={v.id}>
                      {staffDateTime(v.createdAt, true)}（北京时间） · {v.action} {v.reason || ""}
                    </li>
                  ))}
                </ul>
              </details>
            </>
          ) : (
            <p>
              {recovery.targetUnavailable ? "当前目标不可用，请安全刷新重新核验。" : "正在读取…"}
            </p>
          )}
        </CaseWorkArea>
      </div>
    </main>
  );
}
