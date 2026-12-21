"use client";
import { staffDateTime, staffVersion } from "@/lib/staff-display";
import { useEffect, useRef, useState } from "react";
import { VoiceRecorder } from "./VoiceRecorder";
import { VoiceMessage, VoiceSpeechAction } from "./VoiceMessage";
import { StaffCallQueue } from "./CallPanel";
import SupportOperations from "./SupportOperations";
import { featureNames } from "@/lib/support-features";
import { useUnsavedDraft } from "@/components/admin/useDraftProtection";
import { randomClientID } from "@/lib/client-id";
import { staffDraft, type StaffMessageDraft } from "@/lib/staff-mobile-editor";
import { StaffEvent } from "./StaffEvent";
import { supportText } from "@/lib/support";
const modeNames: Record<string, string> = { ai: "AI 接待", human: "人工处理", waiting: "待人工" };
const statusNames: Record<string, string> = {
  open: "待处理",
  "waiting-customer": "等客户",
  resolved: "已解决",
};
const authorNames: Record<string, string> = {
  ai: "AI 助手",
  customer: "客户",
  staff: "员工",
  system: "系统",
};
class AccessLost extends Error {}
export function SupportDesk() {
  const [data, setData] = useState<any>({ conversations: [], teams: [], staff: [] }),
    [id, setId] = useState<number>(),
    [view, setView] = useState<any>(),
    [filter, setFilter] = useState("all"),
    [text, setText] = useState(""),
    [note, setNote] = useState(false),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [team, setTeam] = useState(""),
    [owner, setOwner] = useState(""),
    [at, setAt] = useState("");
  const retry = useRef<StaffMessageDraft | null>(null);
  const account = useRef<number | string | undefined>(undefined);
  const generation = useRef(0);
  const pending = useRef(false);
  const { confirmDiscard } = useUnsavedDraft(!!text);
  const [receipt, setReceipt] = useState("");
  const [refreshID, setRefreshID] = useState(0);
  const refresh = () => setRefreshID((n) => n + 1);
  function clearEditor() {
    setText("");
    setNote(false);
    retry.current = null;
    setReceipt("");
    setView(undefined);
    setId(undefined);
    setTeam("");
    setOwner("");
    setAt("");
  }
  function expire() {
    generation.current++;
    clearEditor();
    account.current = undefined;
    setData({ conversations: [], teams: [], staff: [] });
    setError("当前账号或会话权限已变化，请重新核对工作队列。");
  }
  async function read(target?: number) {
    const r = await fetch("/api/support/staff" + (target ? "?id=" + target : ""), {
      cache: "no-store",
    });
    if ([401, 403, 404].includes(r.status)) throw new AccessLost();
    const j = await r.json();
    if (!r.ok) throw Error(j.error);
    return j;
  }
  useEffect(() => {
    let active = true;
    let loading = false;
    const poll = async () => {
      if (loading || pending.current) return;
      loading = true;
      const stamp = generation.current;
      const current = () => active && stamp === generation.current;
      try {
        const d = await read();
        if (!current()) return;
        if (!d.user?.id || (account.current !== undefined && d.user.id !== account.current)) {
          expire();
          return;
        }
        account.current = d.user.id;
        setData(d);
        setError((message) => (message === "队列更新失败，请检查网络后重试。" ? "" : message));
        if (id) {
          const v = await read(id);
          if (current()) {
            if (v.conversation?.id !== id) return expire();
            setView(v);
          }
        }
      } catch (e) {
        if (!current()) return;
        if (e instanceof AccessLost) expire();
        else setError("队列更新失败，请检查网络后重试。");
      } finally {
        loading = false;
      }
    };
    void poll();
    const timer = setInterval(poll, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id, refreshID]);
  async function act(action: string, extra: any = {}) {
    if (pending.current || !id || view?.conversation?.id !== id) return false;
    pending.current = true;
    generation.current++;
    setReceipt("");
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/support/staff", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, id, revision: view.conversation.revision, ...extra }),
      });
      if ([401, 403, 404].includes(r.status)) {
        expire();
        return false;
      }
      const j = await r.json();
      if (!r.ok || j.ok !== true) throw Error(j.error || "未能核实操作结果，请刷新核对。");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "操作失败");
      return false;
    } finally {
      pending.current = false;
      setBusy(false);
      refresh();
    }
  }
  const c = view?.conversation;
  const changeMode = (internal: boolean) => {
    if (internal === note || !confirmDiscard()) return;
    setNote(internal);
    setText("");
    setReceipt("");
    retry.current = null;
  };
  const cs = data.conversations.filter(
    (x: any) =>
      filter === "all" ||
      (filter === "mine" && x.owner === data.user?.id) ||
      (filter === "unassigned" && !x.team) ||
      (filter === "waiting" && x.mode === "waiting") ||
      (filter === "customer" && x.status === "waiting-customer") ||
      (filter === "resolved" && x.status === "resolved") ||
      (filter === "overdue" &&
        x.status !== "resolved" &&
        x.nextFollowUp &&
        Date.parse(x.nextFollowUp) < Date.now()),
  );
  return (
    <main className="section support-page" data-chat="staff">
      <a href="/admin">← 管理后台</a>
      <h1>华伴客服工作台</h1>
      {data.user?.isAdmin && <a href="/admin/globals/support-settings">客服功能设置</a>}
      <p>对客回复与内部备注分开保存。报价、预约、退款仍由员工确认；此处不会发送外部邮件。</p>
      {error && (
        <p role="alert" className="notice">
          {error}{" "}
          <button type="button" disabled={busy} onClick={refresh}>
            刷新队列
          </button>
        </p>
      )}
      <details>
        <summary>功能开发、配置和启用状态</summary>
        <ul>
          {Object.entries(data.features || {}).map(([key, f]: [string, any]) => (
            <li key={key}>
              {(featureNames as any)[key]}：{f.implemented ? "已开发" : "未开发"} /{" "}
              {f.configured ? "已配置" : "未配置"} / {f.available ? "可用" : "未开放"}
            </li>
          ))}
        </ul>
      </details>
      {data.user && (
        <details className="staff-tools">
          <summary>客服运营与统计</summary>
          <SupportOperations key={data.user.id} />
        </details>
      )}
      {data.features?.humanCalls?.available && <StaffCallQueue locale="zh" />}
      <div className="support-grid">
        <aside className="support-panel" id="staff-queue">
          <label>
            工作队列
            <select value={filter} onChange={(e) => setFilter(e.target.value)}>
              {[
                ["all", "权限范围内全部"],
                ["unassigned", "待分配"],
                ["mine", "本人负责"],
                ["waiting", "待人工接手"],
                ["customer", "等待客户"],
                ["overdue", "跟进逾期"],
                ["resolved", "已解决"],
              ].map(([v, l]) => (
                <option value={v} key={v}>
                  {l}
                </option>
              ))}
            </select>
          </label>
          {data.user && !cs.length && <p role="status">当前队列没有会话。</p>}
          <ul>
            {cs.map((x: any) => (
              <li key={x.id}>
                <button
                  disabled={busy}
                  aria-current={id === x.id ? "true" : undefined}
                  onClick={() => {
                    if (id === x.id) {
                      document.getElementById("staff-chat")?.scrollIntoView();
                      return;
                    }
                    if (!confirmDiscard()) return;
                    generation.current++;
                    clearEditor();
                    setError("");
                    setId(x.id);
                    document.getElementById("staff-chat")?.scrollIntoView();
                    setTeam(String(x.team || ""));
                    setOwner(String(x.owner || ""));
                    setAt(
                      x.nextFollowUp ? new Date(x.nextFollowUp).toISOString().slice(0, 16) : "",
                    );
                  }}
                >
                  #{x.id} · {supportText("zh", x.topic)} · {x.locale}
                  <br />
                  {modeNames[x.mode]} / {statusNames[x.status]}
                </button>
              </li>
            ))}
          </ul>
        </aside>
        <section className="support-panel" id="staff-chat">
          {c && c.id === id ? (
            <>
              <h2>会话 #{id}</h2>
              <nav className="staff-jumps" aria-label="会话操作">
                <a href="#staff-compose">回复与备注</a>
                <a href="#staff-inquiries">关联咨询</a>
                <button
                  disabled={busy}
                  onClick={() => {
                    if (!confirmDiscard()) return;
                    generation.current++;
                    clearEditor();
                    document.getElementById("staff-queue")?.scrollIntoView();
                  }}
                >
                  退出会话
                </button>
              </nav>
              <details className="staff-tools">
                <summary>当前会话复盘</summary>
                <SupportOperations key={id} conversationID={id} />
              </details>
              <p>
                {modeNames[c.mode]} · {statusNames[c.status]} · {staffVersion(c.revision)}
              </p>
              <div className="support-tools">
                <button disabled={busy} onClick={() => act("takeover")}>
                  人工接手
                </button>
                {data.features?.aiReception?.available && (
                  <button disabled={busy || !c.aiConsent} onClick={() => act("resume")}>
                    恢复 AI
                  </button>
                )}
                <button disabled={busy} onClick={() => act("resolve")}>
                  标记已解决
                </button>
              </div>
              {data.user?.isManager && (
                <fieldset>
                  <legend>分配团队与负责人</legend>
                  <select
                    aria-label="团队"
                    disabled={!data.user.isAdmin}
                    value={team}
                    onChange={(e) => {
                      setTeam(e.target.value);
                      setOwner("");
                    }}
                  >
                    <option value="">未分配</option>
                    {data.teams.map((t: any) => (
                      <option key={t.id} value={t.id}>
                        {t.name}
                      </option>
                    ))}
                  </select>
                  <select
                    aria-label="负责人"
                    value={owner}
                    onChange={(e) => setOwner(e.target.value)}
                  >
                    <option value="">未分配</option>
                    {data.staff
                      .filter((s: any) => String(s.team) === team)
                      .map((s: any) => (
                        <option key={s.id} value={s.id}>
                          {s.name}
                        </option>
                      ))}
                  </select>
                  <button disabled={busy} onClick={() => act("assign", { team, owner })}>
                    保存分配
                  </button>
                </fieldset>
              )}
              <label>
                下次跟进时间（UTC）
                <input type="datetime-local" value={at} onChange={(e) => setAt(e.target.value)} />
              </label>
              <button
                disabled={busy}
                onClick={() =>
                  act("followup", { at: at ? new Date(at + "Z").toISOString() : null })
                }
              >
                保存跟进时间
              </button>
              {c.summary && (
                <aside className="notice">
                  <strong>接待摘要 · 请人工核实</strong>
                  <p style={{ whiteSpace: "pre-line" }}>{c.summary}</p>
                </aside>
              )}
              <div className="support-messages">
                {view.messages.map((m: any) => (
                  <article
                    key={m.id}
                    className={
                      "support-message " + (m.visibility === "internal" ? "internal" : m.author)
                    }
                  >
                    <strong>
                      {m.visibility === "internal" ? "内部记录 · 客户不可见" : "对客消息"} ·{" "}
                      {authorNames[m.author] ?? m.author}
                    </strong>
                    {m.author === "system" && m.visibility === "internal" ? (
                      <StaffEvent text={m.text} />
                    ) : (
                      <p>{m.text}</p>
                    )}
                    {m.voiceAudio && (
                      <VoiceMessage
                        audio={typeof m.voiceAudio === "object" ? m.voiceAudio.id : m.voiceAudio}
                        staff
                        locale="zh"
                      />
                    )}
                    {m.voiceTranscript && <p>{m.voiceTranscript}</p>}
                    {m.voiceAudio && data.features?.transcription?.available && (
                      <VoiceSpeechAction
                        conversation={id!}
                        message={m.id}
                        kind="transcribe"
                        staff
                        locale="zh"
                        onDone={refresh}
                      />
                    )}
                    {m.author === "customer" && data.features?.translation?.available && (
                      <button
                        disabled={busy || !c.aiConsent}
                        onClick={() => act("translate", { message: m.id, locale: "zh" })}
                      >
                        生成中文译文（内部）
                      </button>
                    )}
                    <small>{staffDateTime(m.createdAt, true)}（北京时间）</small>
                  </article>
                ))}
              </div>
              <>
                {data.features?.voiceMessages?.available && (
                  <VoiceRecorder conversation={id!} staff locale="zh" onSent={refresh} />
                )}
              </>
              <form
                id="staff-compose"
                className="chat-compose"
                data-internal={note}
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (busy || !id || !text.trim()) return;
                  const action = note ? "note" : "reply";
                  const draft = staffDraft(retry.current, id, action, text) ?? {
                    id,
                    action,
                    text,
                    key: randomClientID(),
                  };
                  retry.current = draft;
                  if (await act(action, { key: draft.key, text: draft.text })) {
                    setText("");
                    retry.current = null;
                    setReceipt(note ? "已保存内部备注，客户不可见。" : "已向客户发送回复。");
                  }
                }}
              >
                <div className="chat-actions" role="group" aria-label="消息接收范围">
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={!note}
                    onClick={() => changeMode(false)}
                  >
                    回复客户
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    aria-pressed={note}
                    onClick={() => changeMode(true)}
                  >
                    内部备注
                  </button>
                </div>
                <label>
                  {note ? "仅员工可见，不发送给客户" : "客户可见，发送后由人工接管"}
                  <textarea
                    required
                    disabled={busy}
                    maxLength={4000}
                    value={text}
                    onChange={(e) => {
                      setReceipt("");
                      setText(e.target.value);
                    }}
                  />
                </label>
                {error && <p className="notice">{error}</p>}
                {receipt && <p role="status">{receipt}</p>}
                <button className="button" disabled={busy || !text.trim()}>
                  {note ? "保存内部备注" : "发送回复并由人工接管"}
                </button>
              </form>
              <h3 id="staff-inquiries">关联咨询</h3>
              {view.inquiries.map((q: any) => (
                <p key={q.id}>
                  <a href={`/admin/collections/inquiries/${q.id}`}>{q.reference}</a> · {q.status} ·{" "}
                  {q.coordinationStage}
                </p>
              ))}
              {!view.inquiries.length && <p>暂无权限内关联咨询；新咨询分配团队后可跟进。</p>}
            </>
          ) : (
            <p>选择会话开始处理。</p>
          )}
        </section>
      </div>
    </main>
  );
}
