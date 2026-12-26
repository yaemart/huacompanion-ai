import { createContext, useContext, useEffect, useEffectEvent, useRef, useState } from "react";
import type { CustomerFundsView } from "../../server/finance/customer-overview";
import { quoteConfirmationSessionHeader } from "../../lib/quote-v3-types";
import { randomClientID } from "../../lib/client-id";
import { rejectedWrite } from "../finance/desk-client";
const api = "/api/business/customer/finance";
export type Identity = { caseID: number; customerID: number; zh: boolean };
type Pending = { action: string; operationKey: string };
type State = { view?: CustomerFundsView; notice?: string; pending?: boolean; busy?: boolean };
export function useFundsSession({ caseID, customerID, zh }: Identity) {
  const [state, set] = useState<State>({});
  const request = useRef<AbortController | undefined>(undefined);
  const slot = "hua-funds:v1:" + customerID + ":" + caseID;
  const t = (cn: string, en: string) => (zh ? cn : en);
  const unavailable = t(
    "付款计划暂不可用，请重新核对。",
    "Payment plan unavailable. Please check again.",
  );
  const unknown = t(
    "结果待核实，请查询原回执，勿重复提交。",
    "Result unknown. Check the original receipt before resubmitting.",
  );
  const success = t(
    "已核对回执。付款线索及转用授权均不代表已入账。",
    "Receipt verified. A payment report or transfer consent does not credit your balance.",
  );
  const verified = (action: string) =>
    action === "request-refund"
      ? t("已核对回执，退款申请已登记。", "Receipt verified. Refund requested.")
      : action === "agree-refund"
        ? t(
            "已核对回执，已记录同意，仍需审批。",
            "Receipt verified. Agreement recorded, subject to approval.",
          )
        : success;
  const changed = t(
    "内容或权限已变化，请核对最新计划并重新选择。",
    "Details or access changed. Review the latest plan and select again.",
  );
  function start() {
    request.current?.abort();
    request.current = new AbortController();
    return request.current.signal;
  }
  async function read(signal: AbortSignal) {
    const r = await fetch(
      api + "/overview?caseID=" + caseID + "&expectedCustomerID=" + customerID,
      { cache: "no-store", redirect: "error", signal },
    );
    if (!r.ok) throw Error();
    const view: CustomerFundsView = await r.json();
    if (view.customerID !== customerID || view.caseID !== caseID || !view.sessionBinding)
      throw Error();
    return view;
  }
  function receipt(result: Record<string, unknown>, pending: Pending) {
    return (
      result.action === pending.action &&
      result.operationKey === pending.operationKey &&
      result.resultCode === (pending.action === "revoke-transfer" ? "revoked" : "recorded")
    );
  }
  async function refresh(signal: AbortSignal, notice?: string) {
    try {
      let view = await read(signal);
      signal.throwIfAborted();
      const raw = sessionStorage.getItem(slot);
      if (raw) {
        try {
          const pending: Pending = JSON.parse(raw);
          const r = await fetch(
            api + "/receipt?operationKey=" + encodeURIComponent(pending.operationKey),
            {
              signal,
              cache: "no-store",
              redirect: "error",
              headers: { [quoteConfirmationSessionHeader]: view.sessionBinding },
            },
          );
          if (!r.ok || !receipt(await r.json(), pending)) throw Error();
          signal.throwIfAborted();
          if (sessionStorage.getItem(slot) !== raw) throw Error();
          sessionStorage.removeItem(slot);
          notice = verified(pending.action);
        } catch {
          // Keep the unresolved key. Recheck current access before rendering public terms alone.
          signal.throwIfAborted();
          const current = await read(signal);
          signal.throwIfAborted();
          const publicView = {
            ...current,
            coverage: undefined,
            refunds: undefined,
            refundSources: undefined,
            transfers: undefined,
            joint: undefined,
            supplement: undefined,
            lines: current.lines.map((l) => ({ ...l, hintPayee: undefined })),
          };
          set({ view: publicView, notice: unknown, pending: true });
          return;
        }
        view = await read(signal);
        signal.throwIfAborted();
      }
      set({ view, notice });
    } catch {
      if (!signal.aborted) set({ notice: unavailable });
    }
  }
  const initial = useEffectEvent(() => void refresh(start()));
  useEffect(() => {
    initial();
    const hide = () => {
      request.current?.abort();
      set({});
    };
    const visibility = () => {
      if (document.hidden) hide();
      else initial();
    };
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", visibility);
    window.addEventListener("blur", hide);
    return () => {
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", visibility);
      window.removeEventListener("blur", hide);
      request.current?.abort();
    };
    // The boundary is keyed by customer and case and remounted by the portal on focus.
  }, [caseID, customerID, zh]);
  async function submit(action: string, data: Record<string, unknown>) {
    const view = state.view;
    if (!view || request.current?.signal.aborted || state.busy || state.pending) return;
    const signal = start();
    set({ busy: true });
    try {
      const latest = await read(signal);
      signal.throwIfAborted();
      if (sessionStorage.getItem(slot) || JSON.stringify(view) !== JSON.stringify(latest))
        return refresh(signal, changed);
      const operationKey = randomClientID();
      const pending = { action, operationKey };
      const raw = JSON.stringify(pending);
      sessionStorage.setItem(slot, raw);
      const body = {
        protocol:
          action === "request-refund" || action === "agree-refund"
            ? "customer-refund-v1"
            : "finance-v1",
        caseID,
        expectedCustomerID: customerID,
        expectedCaseRevision: view.expectedCaseRevision,
        ...pending,
        ...data,
      };
      const r = await fetch(api, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          [quoteConfirmationSessionHeader]: view.sessionBinding,
        },
        // A sent write can still return a definitive refusal after the view is discarded.
        cache: "no-store",
        redirect: "error",
        body: JSON.stringify(body),
      });
      const result = await r.json();
      if (sessionStorage.getItem(slot) !== raw) throw Error();
      const ok = r.status === 200 && receipt(result, pending);
      if (ok || rejectedWrite(r.status, result)) sessionStorage.removeItem(slot);
      if (!signal.aborted) await refresh(signal, ok ? verified(action) : changed);
    } catch {
      if (!signal.aborted) await refresh(signal, unknown);
    }
  }
  return {
    ...state,
    zh,
    submit,
    reload: () => {
      set({});
      void refresh(start());
    },
  };
}
export const FundsContext = createContext<ReturnType<typeof useFundsSession> | null>(null);
export const useFunds = () => useContext(FundsContext);
