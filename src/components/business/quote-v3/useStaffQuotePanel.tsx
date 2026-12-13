"use client";

import { useEffect, useReducer, useRef } from "react";
import { createStaffQuoteV3Recovery, savedStaffQuote, staffQuoteSlot } from "./recovery";
import { staffIntentVerifier } from "./intent";

type Engine = ReturnType<typeof createStaffQuoteV3Recovery>;
type Owner = {
  binding: string;
  engine: Engine;
  check: () => void;
  pending: boolean;
};
type Access = {
  targetVisible: boolean;
  locked: boolean;
  denyStaff: () => void;
  unavailable: () => void;
  acquireForQuote: () => (() => void) | undefined;
};

function caseSeal(caseID: number) {
  try {
    const raw = window.sessionStorage.getItem(staffQuoteSlot);
    const record = raw === null ? null : savedStaffQuote(raw);
    return record?.caseID === caseID ? record.seal : null;
  } catch {
    return undefined;
  }
}

export function useStaffQuotePanel(
  enabled: boolean,
  staffID: number,
  caseID: number | undefined,
  teamID: number | undefined,
  access: Access,
) {
  const current = useRef<Owner | undefined>(undefined);
  const observed = useRef(new Map<number, string>());
  const { denyStaff, unavailable } = access;
  const [, redraw] = useReducer((revision: number) => revision + 1, 0);
  const binding = [staffID, caseID, teamID].join(":");
  useEffect(() => {
    if (!enabled || !caseID) return;
    const targetID = caseID;
    const storage = {
      getItem: (key: string) => window.sessionStorage.getItem(key),
      setItem: (key: string, value: string) => window.sessionStorage.setItem(key, value),
      removeItem: (key: string) => window.sessionStorage.removeItem(key),
    };
    const engine = createStaffQuoteV3Recovery({
      actorID: staffID,
      caseID,
      teamID: teamID ?? 0,
      storage,
      request: (url, init) => fetch(url, init),
      verify: staffIntentVerifier(
        staffID,
        caseID,
        (url, init) => fetch(url, init),
        (status) => {
          if (current.current !== owner) return;
          if (status === 404) unavailable();
          else denyStaff();
        },
      ),
      changed: () => {
        if (current.current !== owner) return;
        if (engine.snapshot().phase === "sending") {
          const seal = caseSeal(targetID);
          if (seal) observed.current.set(targetID, seal);
          owner.pending = true;
        }
        redraw();
      },
    });
    const owner: Owner = { binding, engine, pending: false, check };
    function check() {
      if (current.current !== owner) return;
      engine.hide();
      if (document.hidden || !document.hasFocus()) return;
      const seal = caseSeal(targetID);
      const original = observed.current.get(targetID);
      owner.pending ||= seal !== null || original !== undefined;
      if (original !== undefined && seal !== original) return;
      if (seal) observed.current.set(targetID, seal);
      if (owner.pending) {
        void engine.check().then((verified) => {
          if (verified && current.current === owner && engine.snapshot().phase === "idle") {
            owner.pending = false;
            redraw();
          }
        });
      } else redraw();
    }
    const hide = () => engine.hide();
    const storageChanged = (e: StorageEvent) => {
      if (e.key !== staffQuoteSlot && e.key !== null) return;
      try {
        if (e.storageArea === window.sessionStorage) check();
      } catch {
        owner.pending = true;
        hide();
      }
    };
    current.current = owner;
    check();
    window.addEventListener("blur", hide);
    window.addEventListener("pagehide", hide);
    window.addEventListener("focus", check);
    window.addEventListener("pageshow", check);
    window.addEventListener("storage", storageChanged);
    document.addEventListener("visibilitychange", check);
    return () => {
      current.current = undefined;
      engine.dispose();
      window.removeEventListener("blur", hide);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("focus", check);
      window.removeEventListener("pageshow", check);
      window.removeEventListener("storage", storageChanged);
      document.removeEventListener("visibilitychange", check);
    };
  }, [binding, caseID, teamID, enabled, staffID, denyStaff, unavailable]);

  const owner = enabled && current.current?.binding === binding ? current.current : undefined;
  // Read the slot again at the write boundary, including changes between a render and click.
  function canWrite() {
    if (!enabled || !caseID) return true;
    if (!owner || owner !== current.current || owner.pending) return false;
    if (!observed.current.has(caseID) && caseSeal(caseID) === null) return true;
    owner?.check();
    return false;
  }
  const view = owner?.engine.snapshot();
  const locked = !!(enabled && caseID && (!owner || owner.pending));
  const body =
    access.targetVisible && owner?.pending && view?.phase === "ready" ? view.body : undefined;
  const sending = view?.phase === "sending" || view?.phase === "checking";
  async function retry() {
    if (
      !owner ||
      current.current !== owner ||
      !body ||
      !caseID ||
      owner.engine.snapshot().body !== body ||
      document.hidden ||
      !document.hasFocus()
    )
      return;
    const seal = caseSeal(caseID);
    if (!seal || observed.current.get(caseID) !== seal) return;
    const release = access.acquireForQuote();
    if (!release) return;
    try {
      if (
        (await owner.engine.retry()) &&
        current.current === owner &&
        observed.current.get(caseID) === seal
      ) {
        observed.current.delete(caseID);
        window.location.reload();
      }
    } finally {
      release();
    }
  }
  async function submit(
    body: string,
  ): Promise<"saved" | "pending" | "rejected" | "not-sent" | "blocked"> {
    if (!owner || !caseID || !canWrite() || document.hidden || !document.hasFocus())
      return "blocked";
    const release = access.acquireForQuote();
    if (!release) return "blocked";
    try {
      if (
        window.sessionStorage.getItem(staffQuoteSlot) !== null ||
        !(await owner.engine.check()) ||
        current.current !== owner ||
        owner.engine.snapshot().phase !== "idle"
      )
        return "blocked";
      const saved = await owner.engine.submit(body);
      if (current.current !== owner) return "blocked";
      if (saved || owner.engine.snapshot().phase === "rejected") {
        owner.pending = false;
        observed.current.delete(caseID);
        redraw();
        return saved ? "saved" : "rejected";
      }
      const raw = window.sessionStorage.getItem(staffQuoteSlot);
      if (raw && savedStaffQuote(raw).body === body) return "pending";
      if (raw === null && !owner.pending && !observed.current.has(caseID)) return "not-sent";
      return "blocked";
    } catch {
      return "blocked";
    } finally {
      release();
    }
  }
  const panel =
    owner?.pending && access.targetVisible ? (
      <section
        className="support-panel support-message"
        aria-label="恢复未决报价"
        aria-busy={sending}
      >
        <h2>恢复未决报价</h2>
        <p role="status">
          {view?.phase === "ready"
            ? access.locked
              ? "请先在本页核对原授权或等待当前操作完成，再重试报价。"
              : "请核对原请求。重试使用原键，取得回执后会刷新服务单。"
            : sending
              ? "正在核验原报价请求…"
              : view?.phase === "unknown"
                ? "提交结果待核实，原请求已保留。"
                : view?.phase === "settled"
                  ? "已核实原回执，请刷新服务单。"
                  : "暂时无法核验原请求。请核对登录账号、团队和服务单。"}
        </p>
        {body && (
          <>
            <label>
              原报价请求
              <textarea readOnly rows={5} value={body} />
            </label>
            <button type="button" disabled={access.locked} onClick={retry}>
              按原键重试报价
            </button>
          </>
        )}
        <button type="button" disabled={sending || !owner} onClick={owner?.check}>
          重新核验原报价
        </button>
      </section>
    ) : null;
  return { panel, locked, canWrite, submit };
}
