"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { VoiceRecorder } from "./VoiceRecorder";
import { VoiceMessage, VoiceSpeechAction } from "./VoiceMessage";
import { CallPanel } from "./CallPanel";
import { SupportSatisfaction } from "./SupportOperations";
import { randomClientID } from "@/lib/client-id";
import { HandoffReview } from "./HandoffReview";
import { handoffMessage, recoverMessage, type SupportDraft } from "@/lib/support-recovery";
import { usePublicNavigation } from "../PublicNavigation";
import { Header } from "../Header";
import { InquiryForm } from "../InquiryForm";
import { supportText } from "@/lib/support";
import { localeNames, type Locale, locales } from "@/lib/locales";
function showFeedback(node: HTMLElement | null) {
  if (node && window.matchMedia("(max-width: 750px)").matches)
    node.scrollIntoView({ block: "center" });
}
export function SupportChat({ locale }: { locale: Locale }) {
  const t = (k: string) => supportText(locale, k);
  const [features, setFeatures] = useState<any>();
  const [list, setList] = useState<any[]>([]),
    [id, setId] = useState<number>(),
    [view, setView] = useState<any>(),
    [topic, setTopic] = useState("general"),
    [consent, setConsent] = useState(false),
    [text, setText] = useState(""),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [form, setForm] = useState("");
  const zh = locale === "zh";
  const bilingual = zh || locale === "en";
  const [review, setReview] = useState<SupportDraft["handoff"]>();
  const [offline, setOffline] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const [receipt, setReceipt] = useState("");
  const retry = useRef<SupportDraft | null>(null);
  const sending = useRef(false);
  const version = useRef(0);
  const ai = features?.aiReception?.available === true;
  const navigation = usePublicNavigation();
  const paused = bilingual && navigation?.intakeOpen === false && !navigation.restrictedTrial;
  const closed = features?.textChat?.available === false;
  const startKey = useRef(randomClientID());
  function selectConversation(next?: number) {
    version.current++;
    setError("");
    setReceipt("");
    setConsent(false);
    setId(next);
    setView(undefined);
    setForm("");
    let draft = null;
    try {
      if (next) {
        sessionStorage.setItem("hua-support-active", String(next));
        draft = recoverMessage(sessionStorage.getItem("hua-support-draft:" + next));
      } else sessionStorage.removeItem("hua-support-active");
    } catch {}
    retry.current = draft;
    setReview(draft?.handoff);
    setText(draft?.text || "");
  }
  function saveDraft(value: string, mode: SupportDraft["handoff"] | null = review) {
    const handoff = mode ?? undefined;
    setError("");
    setReceipt("");
    setReview(handoff);
    setText(value);
    const draft = {
      key:
        retry.current?.text === value && retry.current.handoff === handoff
          ? retry.current.key
          : randomClientID(),
      handoff,
      text: value,
    };
    retry.current = draft;
    try {
      if (id) sessionStorage.setItem("hua-support-draft:" + id, JSON.stringify(draft));
    } catch {}
  }
  useEffect(() => {
    try {
      const previous = Number(sessionStorage.getItem("hua-support-active"));
      if (Number.isSafeInteger(previous) && previous > 0) selectConversation(previous);
    } catch {}
  }, []);
  async function detail(target: number) {
    const stamp = version.current;
    const r = await fetch("/api/support?id=" + target, { cache: "no-store" });
    if (!r.ok) throw Error();
    const d = await r.json();
    if (stamp === version.current && d.conversation?.id === target) setView(d);
  }
  useEffect(() => {
    let active = true;
    let reading = false;
    async function poll() {
      if (!active || sending.current || reading) return;
      reading = true;
      const stamp = ++version.current;
      try {
        const r = await fetch("/api/support", { cache: "no-store" });
        if (!r.ok) throw Error();
        const j = await r.json();
        if (!active || stamp !== version.current) return;
        setList(j.conversations || []);
        setFeatures(j.features);
        if (!j.features?.textChat?.available) {
          setView(undefined);
          setOffline(false);
          return;
        }
        if (id) {
          const response = await fetch("/api/support?id=" + id, { cache: "no-store" });
          if (!active || stamp !== version.current) return;
          if (!response.ok) {
            if ([401, 403, 404].includes(response.status)) {
              selectConversation(undefined);
              setError(t("error"));
            }
            throw Error();
          }
          const d = await response.json();
          if (!active || stamp !== version.current) return;
          if (d.conversation?.id !== id) {
            selectConversation(undefined);
            return;
          }
          setView(d);
        }
        setOffline(false);
      } catch {
        if (active && stamp === version.current) setOffline(true);
      } finally {
        reading = false;
      }
    }
    void poll();
    const timer = setInterval(poll, 5000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [id, locale, refresh]);
  async function action(input: any) {
    if (sending.current) return false;
    sending.current = true;
    version.current++;
    setReceipt("");
    setBusy(true);
    setError("");
    try {
      const r = await fetch("/api/support", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(input),
      });
      if (!r.ok) {
        if ([401, 403, 404].includes(r.status)) selectConversation(undefined);
        throw Error();
      }
      const j = await r.json();
      if (input.action === "start") {
        if (!Number.isSafeInteger(j.id) || j.id < 1) throw Error();
        selectConversation(j.id);
        startKey.current = randomClientID();
      } else if (j.ok !== true) throw Error();
      return true;
    } catch {
      setError(t("error"));
      return false;
    } finally {
      sending.current = false;
      setBusy(false);
      setRefresh((n) => n + 1);
    }
  }
  const c = view?.conversation;
  return (
    <>
      <Header locale={locale} />
      <main
        className="section support-page"
        data-chat={bilingual ? "visitor" : undefined}
        dir={locale === "ar" ? "rtl" : "ltr"}
      >
        <h1>{t("title")}</h1>
        <p>{t("intro")}</p>
        <p className="notice">{t("privacy")}</p>
        {offline && (
          <p className="notice" role="alert">
            {zh
              ? "暂时无法刷新对话，请检查网络。"
              : "Unable to refresh this chat. Check your connection."}{" "}
            <button disabled={busy} onClick={() => setRefresh((n) => n + 1)}>
              {zh ? "重新连接" : "Reconnect"}
            </button>
          </p>
        )}
        {closed ? (
          <section className="support-panel" role="status">
            <h2>{zh ? "文字客服暂时关闭" : "Chat is currently closed"}</h2>
            <Link href={`/${locale}/contact`}>{zh ? "查看联系方式" : "See contact options"}</Link>
          </section>
        ) : (
          <div className="support-grid">
            {list.length > 0 && (
              <aside className="support-panel">
                <h2>{t("history")}</h2>
                <button disabled={busy} onClick={() => selectConversation(undefined)}>
                  {t("start")}
                </button>
                <ul>
                  {list.map((c) => (
                    <li key={c.id}>
                      <button
                        aria-current={id === c.id ? "true" : undefined}
                        disabled={busy}
                        onClick={() => {
                          if (id !== c.id) selectConversation(c.id);
                          document.getElementById("current-chat")?.scrollIntoView();
                        }}
                      >
                        {t(c.topic)} · #{c.id}
                      </button>
                    </li>
                  ))}
                </ul>
              </aside>
            )}
            <section className="support-panel" id="current-chat">
              {error && (
                <p role="alert" ref={showFeedback} className="notice">
                  {error}
                </p>
              )}
              {receipt && (
                <p role="status" ref={showFeedback} className="chat-receipt">
                  {receipt}
                </p>
              )}
              {!id ? (
                <form
                  onSubmit={async (e) => {
                    e.preventDefault();
                    if (!features?.textChat?.available || busy) return;
                    await action({
                      action: "start",
                      key: startKey.current,
                      locale,
                      topic,
                      aiConsent: ai && consent,
                    });
                  }}
                >
                  <label>
                    {t("start")}
                    <select
                      disabled={busy}
                      value={topic}
                      onChange={(e) => {
                        setTopic(e.target.value);
                        startKey.current = randomClientID();
                      }}
                    >
                      {["general", "business", "housekeeping"].map((k) => (
                        <option key={k} value={k}>
                          {t(k)}
                        </option>
                      ))}
                    </select>
                  </label>
                  {ai ? (
                    <label className="support-consent">
                      <input
                        type="checkbox"
                        disabled={busy}
                        checked={consent}
                        onChange={(e) => {
                          setConsent(e.target.checked);
                          startKey.current = randomClientID();
                        }}
                      />
                      {t("consent")}
                    </label>
                  ) : (
                    features && <p className="notice">{t("unavailable")}</p>
                  )}
                  <button className="button" disabled={busy || !features?.textChat?.available}>
                    {bilingual && !ai ? (zh ? "给人工留言" : "Message our team") : t("start")}
                  </button>
                </form>
              ) : c && c.id === id ? (
                <>
                  <h2>
                    {t(c.topic)} · #{id}
                  </h2>
                  {(features?.aiCalls?.available || features?.humanCalls?.available) && (
                    <CallPanel key={id} conversation={c} locale={locale} />
                  )}
                  <p role="status">
                    {c.status === "resolved"
                      ? t("resolved")
                      : c.mode === "ai"
                        ? t("ai")
                        : c.mode === "human"
                          ? t("humanMode")
                          : t("waiting")}
                  </p>
                  {!view.aiAvailable && c.mode === "ai" && (
                    <p className="notice">{t("unavailable")}</p>
                  )}
                  <div className="support-tools">
                    {ai && !c.aiConsent && (
                      <label>
                        <input
                          type="checkbox"
                          checked={false}
                          disabled={busy}
                          onChange={() => action({ action: "consent", id, aiConsent: true })}
                        />
                        {t("consent")}
                      </label>
                    )}
                    {(c.aiConsent || c.mode === "ai") && (
                      <button disabled={busy} onClick={() => action({ action: "handoff", id })}>
                        {t("withdraw")}
                      </button>
                    )}
                    <label>
                      {localeNames[locale]}
                      <select
                        aria-label="Conversation language"
                        value={c.locale}
                        disabled={busy}
                        onChange={(e) => action({ action: "language", id, locale: e.target.value })}
                      >
                        {locales.map((l) => (
                          <option key={l} value={l}>
                            {localeNames[l]}
                          </option>
                        ))}
                      </select>
                    </label>
                  </div>
                  <div
                    className="support-messages"
                    aria-live="polite"
                    aria-relevant="additions text"
                  >
                    {view.messages.map((m: any) => (
                      <article key={m.id} className={"support-message " + m.author}>
                        <strong>{t(m.author === "customer" ? "you" : m.author)}</strong>
                        <p>{m.text}</p>
                        {m.voiceAudio && <VoiceMessage audio={m.voiceAudio} locale={locale} />}{" "}
                        {m.voiceTranscript && (
                          <>
                            <p>{m.voiceTranscript}</p>
                            <button disabled={busy} onClick={() => saveDraft(m.voiceTranscript)}>
                              {t("reviewTranscript")}
                            </button>
                          </>
                        )}
                        {m.voiceAudio && features?.transcription?.available && (
                          <VoiceSpeechAction
                            conversation={id}
                            message={m.id}
                            kind="transcribe"
                            locale={locale}
                            onDone={() => detail(id)}
                          />
                        )}{" "}
                        {!m.voiceAudio && features?.speechPlayback?.available && (
                          <VoiceSpeechAction
                            conversation={id}
                            message={m.id}
                            kind="synthesize"
                            locale={locale}
                          />
                        )}{" "}
                        {m.citations?.map((s: any) => (
                          <Link key={s.id} href={s.url}>
                            {s.title} ↗
                          </Link>
                        ))}
                        <small>{new Date(m.createdAt).toLocaleString(locale)}</small>
                      </article>
                    ))}
                  </div>
                  <>
                    {features?.voiceMessages?.available && (
                      <VoiceRecorder conversation={id} locale={locale} onSent={() => detail(id)} />
                    )}
                  </>
                  <form
                    className="chat-compose"
                    onSubmit={async (e) => {
                      e.preventDefault();
                      if (busy || !features?.textChat?.available) return;
                      const outgoing = review ? handoffMessage(review, text) : text.trim();
                      if (outgoing.length > 4000 || (!review && !outgoing)) return;
                      if (!retry.current || retry.current.text !== text)
                        retry.current = { key: randomClientID(), text, handoff: review };
                      const payload = outgoing
                        ? { action: "message", id, key: retry.current.key, text: outgoing }
                        : { action: "handoff", id };
                      if (await action(payload)) {
                        setReview(undefined);
                        if (review)
                          setReceipt(
                            zh
                              ? "已转交人工，请稍后回到此对话查看回复。"
                              : "Handed over. Return to this conversation later for a reply.",
                          );
                        setText("");
                        retry.current = null;
                        try {
                          sessionStorage.removeItem("hua-support-draft:" + id);
                        } catch {}
                      }
                    }}
                  >
                    <label>
                      {review
                        ? zh
                          ? "给工作人员的留言（可选）"
                          : "Message for staff (optional)"
                        : t("message")}
                      <textarea
                        disabled={busy}
                        required={!review}
                        maxLength={4000}
                        value={text}
                        onChange={(e) => saveDraft(e.target.value)}
                      />
                    </label>
                    {review ? (
                      <HandoffReview
                        locale={review}
                        text={text}
                        busy={busy}
                        cancel={() => saveDraft(text, null)}
                      />
                    ) : (
                      <div className="chat-actions">
                        <button
                          type="submit"
                          className="button"
                          disabled={busy || !text.trim() || !features?.textChat?.available}
                        >
                          {t("send")}
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => {
                            if (locale === "zh" || locale === "en") saveDraft(text, locale);
                            else void action({ action: "handoff", id });
                          }}
                        >
                          {t("human")}
                        </button>
                      </div>
                    )}
                  </form>
                  {!!view.inquiries?.length && (
                    <section>
                      <h3>{t("progress")}</h3>
                      {view.inquiries.map((q: any) => (
                        <p key={q.reference}>
                          {q.reference} · {t(q.stage || q.status)}
                        </p>
                      ))}
                    </section>
                  )}
                  <SupportSatisfaction
                    conversationID={id}
                    resolved={c.status === "resolved"}
                    locale={locale}
                  />
                  <section>
                    {paused ? (
                      <p className="notice">
                        {zh
                          ? "正式需求提交暂时关闭，您仍可在本对话中留言。"
                          : "Service requests are paused. You can still leave a message here."}
                      </p>
                    ) : (
                      <>
                        <h3>{t("request")}</h3>
                        {bilingual && c.proposedRequest && (
                          <p className="notice">
                            {zh
                              ? "以下是建议填写的需求。请逐项核对，只有您确认后才会提交。"
                              : "These are suggested details. Check each field before you confirm and submit."}
                          </p>
                        )}
                        <div className="support-tools">
                          {["business", "housekeeping"].map((k) => (
                            <button key={k} onClick={() => setForm(form === k ? "" : k)}>
                              {t(k)}
                            </button>
                          ))}
                        </div>
                        {form && (
                          <InquiryForm
                            key={`${id}:${form}`}
                            locale={locale}
                            kind="request"
                            initialService={form}
                            supportConversation={id}
                            initialValues={c.proposedRequest || undefined}
                          />
                        )}
                      </>
                    )}
                  </section>
                </>
              ) : (
                <p role="status">…</p>
              )}
            </section>
          </div>
        )}
      </main>
    </>
  );
}
