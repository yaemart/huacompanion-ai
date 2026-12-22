import { useEffect, useRef, useState } from "react";
import { StaffActionButton } from "../../admin/StaffActionButton";
import { staffQuoteCommand, type QuoteActionProps } from "./staff-command";

export function Send({ data, quote, locked, submit, settled }: QuoteActionProps) {
  const deadline = Date.parse(quote.expiresAt);
  const [expired, setExpired] = useState(() => !(deadline > Date.now()));
  const [error, setError] = useState("");
  const sending = useRef(false);

  useEffect(() => {
    let timer: number | undefined;
    function checkExpiry() {
      const remaining = deadline - Date.now();
      setExpired(!(remaining > 0));
      if (remaining > 0) timer = window.setTimeout(checkExpiry, Math.min(remaining, 2_147_483_647));
    }
    checkExpiry();
    return () => window.clearTimeout(timer);
  }, [deadline]);

  const blocked =
    !!data.finance && (data.finance.review?.quoteID !== quote.id || !data.finance.review.approved);
  async function send() {
    if (blocked) return;
    if (locked || !data.canSend || sending.current || document.hidden || !document.hasFocus())
      return;
    if (!(deadline > Date.now())) {
      setExpired(true);
      return;
    }
    sending.current = true;
    setError("");
    try {
      const outcome = await submit(JSON.stringify(staffQuoteCommand(data, quote, "send")));
      if (outcome === "saved") settled("已取得发送回执。");
      else if (outcome === "rejected")
        settled("本次未发出。请核对服务单版本、报价有效期及原目录引用。");
      else if (outcome === "not-sent") setError("本次未发出，请重新核实后再试。");
      else if (outcome === "blocked") setError("暂时无法发出，请核对员工身份及未决请求。");
    } finally {
      sending.current = false;
    }
  }
  const reason = blocked
    ? "请先完成本版独立付款审批。"
    : expired
      ? "此报价已过期，请另存新版后重新送审。"
      : !data.canSend
        ? "当前服务单阶段不能发出报价。"
        : locked
          ? "请先完成当前编辑或未决操作。"
          : undefined;
  return (
    <section aria-label="发出报价">
      <p>发出后，此版本将替代本单已发出或已确认的报价，等待客户确认。</p>
      <StaffActionButton reason={reason} onClick={send}>
        发出此版本
      </StaffActionButton>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
