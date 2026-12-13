"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SubmitGrant } from "./grant-input";
import type { AccessTarget } from "../../lib/customer-access";
import { accessRecoveryKey, createAccessRecovery, type RecoverySnapshot } from "./access-recovery";
type Engine = ReturnType<typeof createAccessRecovery>;
export function useAccessRecovery(
  staffID: number,
  target: AccessTarget | undefined,
  onExpired: () => void,
  parentBusy = false,
) {
  const engine = useRef<Engine | undefined>(undefined);
  const binding = (target ? target.kind + ":" + target.id : "none") + ":" + staffID;
  const loaded = useRef("");
  const blocked = useRef(new Set<string>());
  const owner = useRef(staffID);
  const visible = useRef(true);
  const denied = useRef(false);
  const lease = useRef<symbol | undefined>(undefined);
  const [writing, setWriting] = useState(false);
  const [state, setState] = useState<{ binding: string; value: RecoverySnapshot }>({
    binding: "",
    value: { canRetry: false, locked: true, busy: false, message: "正在核对授权恢复状态…" },
  });
  const [hidden, setHidden] = useState(false);
  useEffect(() => {
    owner.current = staffID;
    blocked.current.clear();
    lease.current = undefined;
    setWriting(false);
    denied.current = false;
    visible.current = !document.hidden && document.hasFocus();
    setHidden(!visible.current);
    const current = createAccessRecovery({
      staffID,
      storage: {
        getItem: (key) => window.sessionStorage.getItem(key),
        setItem: (key, value) => window.sessionStorage.setItem(key, value),
        removeItem: (key) => window.sessionStorage.removeItem(key),
      },
      request: (url, init) => fetch(url, init),
      changed: (value) => setState({ binding: loaded.current, value }),
      unavailable: (t) => blocked.current.add(t.kind + ":" + t.id + ":" + staffID),
      expired: () => {
        denied.current = true;
        onExpired();
      },
    });
    engine.current = current;
    const hide = () => {
      visible.current = false;
      setHidden(true);
      current.hide();
    };
    const show = () => {
      if (document.hidden || !document.hasFocus()) return;
      visible.current = true;
      setHidden(false);
      void current.refresh();
    };
    const visibility = () => (document.hidden ? hide() : show());
    const storage = (event: StorageEvent) => {
      if (event.key !== accessRecoveryKey && event.key !== null) return;
      try {
        if (event.storageArea !== window.sessionStorage) return;
        const active = visible.current && document.hasFocus() && !document.hidden;
        hide();
        if (active) show();
      } catch {
        hide();
      }
    };
    window.addEventListener("blur", hide);
    window.addEventListener("pagehide", hide);
    window.addEventListener("focus", show);
    window.addEventListener("pageshow", show);
    window.addEventListener("storage", storage);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      current.dispose();
      if (engine.current === current) engine.current = undefined;
      window.removeEventListener("blur", hide);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("focus", show);
      window.removeEventListener("pageshow", show);
      window.removeEventListener("storage", storage);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [staffID, onExpired]);
  const kind = target?.kind,
    id = target?.id;
  useEffect(() => {
    loaded.current = binding;
    void engine.current?.load(kind && id ? { kind, id } : undefined);
  }, [binding, kind, id, onExpired]);
  const current = state.binding === binding ? state.value : undefined;
  const targetUnavailable = blocked.current.has(binding);
  const locked = targetUnavailable || hidden || !current || current.locked || writing || parentBusy;
  const draft = hidden || targetUnavailable ? undefined : current?.draft;
  const canWrite = () =>
    !denied.current &&
    !blocked.current.has(binding) &&
    !lease.current &&
    !parentBusy &&
    visible.current &&
    loaded.current === binding &&
    !!engine.current &&
    !engine.current.snapshot().locked;
  const acquire = () => {
    if (!canWrite()) return;
    const token = Symbol();
    lease.current = token;
    setWriting(true);
    return () => {
      if (lease.current !== token) return;
      lease.current = undefined;
      setWriting(false);
    };
  };
  const deny = useCallback(() => {
    if (owner.current === staffID && loaded.current === binding) engine.current?.deny();
  }, [staffID, binding]);
  const denyStaff = useCallback(() => {
    if (owner.current === staffID) engine.current?.deny();
  }, [staffID]);
  const unavailable = useCallback(() => {
    if (owner.current !== staffID || loaded.current !== binding) return;
    blocked.current.add(binding);
    const original = engine.current?.snapshot().originalTarget;
    engine.current?.hide(!!original && (original.kind !== kind || original.id !== id));
  }, [staffID, binding, kind, id]);
  return {
    busy: writing || parentBusy || current?.busy === true,
    targetVisible: !!current && !hidden && !targetUnavailable && !denied.current,
    originalTarget: hidden ? undefined : current?.originalTarget,
    canNavigate: () =>
      !denied.current && !lease.current && !parentBusy && !engine.current?.snapshot().busy,
    denyStaff,
    targetUnavailable,
    unavailable,
    reload: () => {
      if (denied.current || parentBusy || lease.current || engine.current?.snapshot().busy) return;
      if (engine.current?.prepareReload()) window.location.reload();
    },
    locked,
    deny,
    canWrite,
    acquire,
    acquireForQuote: () => {
      try {
        const draft = engine.current?.snapshot().draft;
        const raw = window.sessionStorage.getItem(accessRecoveryKey);
        if (raw !== (draft ? JSON.stringify(draft) : null)) return;
        return acquire();
      } catch {
        return;
      }
    },
    confirmation: current?.confirmation ?? 0,
    confirmedKey: current?.confirmedKey,
    start: (async (customerID, input, started, expectedReceipt, imported) => {
      if (!canWrite()) return false;
      const current = engine.current!;
      const result = current.start(customerID, input, expectedReceipt, undefined, imported);
      const key = current.snapshot().draft?.operationKey;
      if (key) started?.(key);
      return result;
    }) as SubmitGrant,
    panel: (
      <section
        className="support-panel support-message"
        aria-label="恢复原授权请求"
        aria-busy={current?.busy}
      >
        <p role="status">
          {hidden
            ? "页面离开后恢复资料已隐藏，请安全刷新。"
            : current?.message || (locked ? "正在核对授权恢复状态…" : "当前没有待恢复授权操作。")}
        </p>
        {draft && (
          <>
            <p>
              客户 #{draft.customerID} · {draft.target.kind === "service-case" ? "服务单" : "咨询"}{" "}
              #{draft.target.id}
            </p>
            <p>请求含核验证据，仅在本机会话暂存。核对后仅按原正文和原键重试。</p>
            <textarea aria-label="原授权请求" readOnly rows={6} value={draft.body} />
            <button
              disabled={!current?.canRetry || current?.busy || parentBusy || writing}
              onClick={() => {
                if (!parentBusy && !lease.current) void engine.current?.retry();
              }}
            >
              按原请求重试
            </button>
          </>
        )}
        <button
          disabled={current?.busy || parentBusy || writing}
          onClick={() => {
            if (parentBusy || lease.current) return;
            visible.current = !document.hidden && document.hasFocus();
            setHidden(!visible.current);
            if (visible.current && blocked.current.has(binding)) {
              if (engine.current?.prepareReload()) window.location.reload();
            } else if (visible.current) void engine.current?.refresh();
          }}
        >
          安全刷新
        </button>
      </section>
    ),
  };
}
