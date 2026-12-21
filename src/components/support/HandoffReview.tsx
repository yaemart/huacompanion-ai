import { handoffMessage } from "@/lib/support-recovery";

export function HandoffReview({
  locale,
  text,
  busy,
  cancel,
}: {
  locale: "en" | "zh";
  text: string;
  busy: boolean;
  cancel: () => void;
}) {
  const zh = locale === "zh";
  const message = handoffMessage(locale, text);
  const over = message.length - 4000;
  return (
    <section className="handoff-review" aria-label={zh ? "转人工核对" : "Review handover"}>
      <h3>{zh ? "核对转交内容" : "Review your message"}</h3>
      <p>
        {zh
          ? "工作人员可查看本次对话。转人工会停止 AI 回复，不会确认报价或更改订单。"
          : "Staff can read this conversation. Handing over stops AI replies. It does not accept a quote or change an order."}
      </p>
      {message ? (
        <blockquote dir="auto">{message}</blockquote>
      ) : (
        <p>
          {zh
            ? "只转交已有对话，不发送新留言。"
            : "Share the existing conversation without a new message."}
        </p>
      )}
      {over > 0 && (
        <p role="alert">
          {zh ? `请删减 ${over} 个字符后再发送。` : `Remove ${over} characters before sending.`}
        </p>
      )}
      <button type="submit" className="button" disabled={busy || over > 0}>
        {message
          ? zh
            ? "确认发送给人工"
            : "Send to staff"
          : zh
            ? "确认转人工"
            : "Request human support"}
      </button>
      <button type="button" disabled={busy} onClick={cancel}>
        {zh ? "返回对话" : "Back to chat"}
      </button>
    </section>
  );
}
