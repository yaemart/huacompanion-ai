"use client";
import { useEffect, useRef, useState } from "react";
import type { AccessTarget } from "../../lib/customer-access";
import { createAccessRecovery, type RecoverySnapshot } from "./access-recovery";
export function useAccessRecovery(
  staffID: number,
  target: AccessTarget | undefined,
  onExpired: () => void,
) {
  const [snapshot, setSnapshot] = useState<RecoverySnapshot>({
    locked: true,
    busy: false,
    message: "正在核对授权恢复状态…",
  });
  const operation = useRef<ReturnType<typeof createAccessRecovery> | null>(null);
  const currentTarget = useRef(target),
    visible = useRef(true);
  const kind = target?.kind,
    id = target?.id;
  useEffect(() => {
    let current: ReturnType<typeof createAccessRecovery>;
    try {
      current = createAccessRecovery({
        staffID,
        storage: window.sessionStorage,
        request: fetch,
        changed: setSnapshot,
        expired: onExpired,
      });
      operation.current = current;
    } catch {
      setSnapshot({
        locked: true,
        busy: false,
        message: "无法使用本机会话存储，请恢复存储后刷新。",
      });
      return;
    }
    visible.current = !document.hidden && document.hasFocus();
    const hide = () => {
      visible.current = false;
      current.hide();
    };
    const show = () => {
      if (document.hidden || !document.hasFocus()) return;
      visible.current = true;
      void current.load(currentTarget.current);
    };
    const visibility = () => (document.hidden ? hide() : show());
    window.addEventListener("blur", hide);
    window.addEventListener("pagehide", hide);
    window.addEventListener("focus", show);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      current.dispose();
      operation.current = null;
      window.removeEventListener("blur", hide);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("focus", show);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [staffID, onExpired]);
  useEffect(() => {
    currentTarget.current = kind && id ? { kind, id } : undefined;
    if (visible.current) void operation.current?.load(currentTarget.current);
    else operation.current?.hide();
  }, [staffID, onExpired, kind, id]);
  const draft =
    snapshot.draft?.target.kind === kind && snapshot.draft?.target.id === id
      ? snapshot.draft
      : undefined;
  return {
    locked: snapshot.locked,
    blocked: () => operation.current?.snapshot().locked ?? true,
    start: (customerID: number, body: Record<string, unknown>) =>
      operation.current?.start(customerID, body),
    recovery:
      snapshot.locked || draft || snapshot.message ? (
        <section className="support-panel" aria-label="恢复原授权请求">
          <h2>核对原授权操作</h2>
          <p>结果未确认时，其他业务写入保持冻结。核验依据仅本机会话暂存，确认后清除。</p>
          {draft && (
            <>
              <p>
                客户 #{draft.customerID}；{draft.target.kind === "inquiry" ? "咨询" : "服务单"} #
                {draft.target.id}。
              </p>
              <details>
                <summary>查看或复制原请求</summary>
                <textarea aria-label="原授权请求" readOnly value={draft.body} />
              </details>
              <button
                type="button"
                disabled={snapshot.busy}
                onClick={() => {
                  void operation.current?.retry();
                }}
              >
                按原请求重试
              </button>
            </>
          )}
          <button
            type="button"
            disabled={snapshot.busy}
            onClick={() => {
              void operation.current?.refresh();
            }}
          >
            安全刷新
          </button>
          {!draft && <p>请先核验原操作身份、服务单与范围。</p>}
          <p role="status">{snapshot.message}</p>
        </section>
      ) : null,
  };
}
