import { useCallback, useEffect, useRef, useState } from "react";
import type { QuoteV3CustomerTarget } from "./quote-v3/draft";
import type { Locale } from "../../lib/locales";
import { customerCopy } from "../../lib/customer-copy";
import { quoteTime } from "../../lib/quote-time";
import { validateQuote } from "../../lib/business";
import { createQuoteV3CustomerRecovery } from "./quote-v3/recovery.ts";
import { quoteConfirmDraft, type QuoteConfirmTarget } from "./quote-confirm-draft.ts";
import type { AccessCaseView, AccessQuoteView } from "../../server/customer/business-projection";
type ConfirmCase = Pick<AccessCaseView, "id" | "stage" | "latestQuote" | "capabilities">;
export function quoteConfirmable(
  customerID: number,
  c: ConfirmCase,
  q: AccessQuoteView,
  track?: "legacy",
) {
  try {
    if (
      q.lineFormat === 3 ||
      c.capabilities.view !== true ||
      c.capabilities.confirmQuote !== true ||
      q.id !== c.latestQuote ||
      q.status !== "sent" ||
      c.stage !== "awaiting-confirmation" ||
      !Number.isSafeInteger(q.revision) ||
      Number(q.revision) < 1
    )
      return;
    if (validateQuote(q).totalMinor !== q.totalMinor) return;
    const target = {
      customerID,
      caseID: c.id,
      quoteID: q.id as number,
      expectedQuoteUpdatedAt: q.updatedAt,
      ...(track ? { track } : {}),
    };
    quoteConfirmDraft(target, "00000000-0000-4000-8000-000000000000");
    return target;
  } catch {
    return;
  }
}
function showOutcome(node: HTMLElement | null) {
  if (node && window.matchMedia("(max-width: 750px)").matches)
    node.scrollIntoView({ block: "center" });
}
type Engine = ReturnType<typeof createQuoteV3CustomerRecovery>;
export function useQuoteConfirmation(
  customerID: number,
  onExpired: (status?: number) => void,
  reload: (caseID?: number) => void,
  track?: "legacy",
  busy = false,
) {
  const paused = useRef(busy);
  paused.current = busy;
  const engine = useRef<Engine | undefined>(undefined),
    ready = useRef(false),
    missing = useRef(false);
  const [state, setState] = useState<ReturnType<Engine["snapshot"]>>(),
    [success, setSuccess] = useState(false);
  const verify = useCallback(async () => {
    const current = engine.current;
    if (!current) return;
    missing.current = false;
    const good = await current.check();
    if (engine.current === current) {
      ready.current = good;
      setState(current.snapshot());
      if (!good && current.snapshot().locked && !current.snapshot().blocked && !missing.current)
        onExpired(503);
    }
  }, [onExpired]);
  useEffect(() => {
    ready.current = false;
    const abort = new AbortController();
    const current = createQuoteV3CustomerRecovery({
      customerID,
      track,
      storage: {
        getItem: (k) => window.sessionStorage.getItem(k),
        setItem: (k, v) => window.sessionStorage.setItem(k, v),
        removeItem: (k) => window.sessionStorage.removeItem(k),
      },
      request: (url, init) => fetch(url, { ...init, signal: abort.signal }),
      changed: () => {
        if (engine.current === current) setState(current.snapshot());
      },
      expired: () => onExpired(401),
      invalid: () => onExpired(503),
      unavailable: () => {
        missing.current = true;
        ready.current = false;
        reload();
      },
    });
    engine.current = current;
    void verify();
    return () => {
      current.dispose();
      if (engine.current === current) engine.current = undefined;
      abort.abort();
    };
  }, [customerID, onExpired, reload, verify, track]);
  const run = async (work: (current: Engine) => Promise<boolean>) => {
    const current = engine.current;
    if (paused.current || !current || !ready.current || current.snapshot().busy) return;
    setSuccess(false);
    const done = await work(current);
    if (engine.current !== current) return;
    const value = current.snapshot();
    if (done) {
      setSuccess(true);
      reload();
    } else if (value.locked && !value.draft && !value.blocked && !missing.current) onExpired(503);
  };
  return {
    locked: busy || !state || !ready.current || state.locked || state.busy,
    start: (target: QuoteConfirmTarget, consent: boolean) =>
      void run((c) => c.start(target, consent)),
    submit: (target: QuoteV3CustomerTarget, consent: boolean) =>
      void run((c) => c.submit(target, consent)),
    panel: (locale: Locale) => {
      const zh = locale === "zh",
        t = customerCopy(locale),
        d = state?.draft;
      if (state && ready.current && !state.locked)
        return success ? (
          <p className="quote-success" ref={showOutcome} role="status">
            {t[28]}
          </p>
        ) : null;
      return (
        <section
          className="quote-recovery"
          ref={d && !state?.busy ? showOutcome : undefined}
          aria-label={zh ? "报价确认恢复" : "Quote confirmation recovery"}
          aria-busy={state?.busy ?? true}
        >
          <p role="status">
            {state?.blocked || missing.current
              ? zh
                ? "恢复记录不可用，请联系工作人员。"
                : "Recovery unavailable. Contact our team."
              : !ready.current
                ? zh
                  ? "正在核对先前确认，请稍候或重新核验。"
                  : "Checking prior confirmation. Please wait or check again."
                : state?.state === "conflict"
                  ? zh
                    ? "此报价暂无法确认，请重新核对。"
                    : "This quote could not be confirmed. Review it again."
                  : zh
                    ? "确认结果未知，请重试原提交。"
                    : "Confirmation result unknown. Retry the original submission."}
          </p>
          {d && (
            <p>
              {zh ? "原服务单／报价" : "Original service / quote"}: #{d.caseID} / #{d.quoteID}
            </p>
          )}
          {d ? (
            <button
              hidden={state?.format3 && d.state === "conflict"}
              disabled={busy || state?.busy}
              onClick={() => void run((c) => c.retry())}
            >
              {zh ? "重试原提交" : "Retry original confirmation"}
            </button>
          ) : (
            <button
              disabled={busy || !state || state.busy || state.blocked}
              onClick={() => {
                if (!paused.current) void verify();
              }}
            >
              {zh ? "重新核验" : "Check again"}
            </button>
          )}
          {d?.state === "conflict" && (
            <button
              disabled={busy || state?.busy}
              onClick={() => {
                if (!paused.current && engine.current?.reviewConflict()) {
                  ready.current = false;
                  reload(state?.format3 ? d.caseID : undefined);
                  void verify();
                }
              }}
            >
              {zh ? "核对新版报价" : "Review updated quote"}
            </button>
          )}
        </section>
      );
    },
  };
}
export function QuoteConfirm({
  customerID,
  serviceCase,
  quote,
  locale,
  control,
  track,
}: {
  customerID: number;
  serviceCase: ConfirmCase;
  quote: AccessQuoteView;
  locale: Locale;
  control: Pick<ReturnType<typeof useQuoteConfirmation>, "locked" | "start">;
  track?: "legacy";
}) {
  const [agree, setAgree] = useState(false),
    t = customerCopy(locale);
  const deadline = quote.lineFormat === 3 ? NaN : quoteTime(quote.expiresAt);
  const [elapsed, setElapsed] = useState(false);
  useEffect(() => {
    if (!Number.isFinite(deadline) || quote.status !== "sent" || deadline <= Date.now()) return;
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      const left = deadline - Date.now();
      if (left <= 0) setElapsed(true);
      else timer = setTimeout(check, Math.min(left, 2147483647));
    }
    check();
    return () => clearTimeout(timer);
  }, [deadline, quote.status]);
  const target = quoteConfirmable(customerID, serviceCase, quote, track);
  if (elapsed)
    return (
      <p role="status" className="quote-expired">
        {locale === "zh" ? "报价已过期，请刷新核对。" : "Quote expired. Refresh to review."}
      </p>
    );
  if (
    !target ||
    typeof quote.revision !== "number" ||
    typeof quote.totalMinor !== "number" ||
    typeof quote.currency !== "string"
  )
    return null;
  return (
    <fieldset disabled={control.locked}>
      <legend>
        {t[24]} {quote.revision} · {(quote.totalMinor / 100).toFixed(2)} {quote.currency}
      </legend>
      <label>
        <input
          type="checkbox"
          checked={agree}
          onChange={(e) => {
            if (!control.locked) setAgree(e.target.checked);
          }}
        />
        {t[26]}
      </label>
      <button
        disabled={control.locked || !agree}
        onClick={() => {
          const current = quoteConfirmable(customerID, serviceCase, quote, track);
          if (!control.locked && agree && current) control.start(current, true);
        }}
      >
        {t[13]}
      </button>
    </fieldset>
  );
}
