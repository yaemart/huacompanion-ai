import { retainCustomerDeliveries } from "../customer/portal-session";
import { useState, useEffect, useRef } from "react";
import type { staffDeliveryWorkspace } from "../../server/delivery/staff-workspace";
import type { customerDeliveryWorkspace } from "../../server/delivery/amendment-confirm";
import { quoteConfirmationSessionHeader } from "../../lib/quote-v3-types";
export type StaffView = Awaited<ReturnType<typeof staffDeliveryWorkspace>>;
export type CustomerView = Awaited<ReturnType<typeof customerDeliveryWorkspace>>;
type View = StaffView | CustomerView;
export type Choice = { label: string; intent: object; reason?: boolean };
type Notice = "unavailable" | "conflict" | "denied" | "saved" | "storage" | "pending" | "invalid";
type Pending = { slot: string; body: string };
class Denied extends Error {}
function sessionHeaders(v?: View): Record<string, string> {
  return v && "sessionBinding" in v ? { [quoteConfirmationSessionHeader]: v.sessionBinding } : {};
}
function validateBody(body: string, view: View) {
  const cmd = JSON.parse(body);
  if (
    cmd.caseID !== view.caseID ||
    typeof cmd.operationKey !== "string" ||
    ("actorID" in view
      ? cmd.expectedActorID !== view.actorID || cmd.protocol !== "delivery-itemize-v1"
      : cmd.expectedCustomerID !== view.customerID ||
        cmd.explicit !== true ||
        !["delivery-decision-v1", "delivery-amendment-confirm-v1"].includes(cmd.protocol))
  )
    throw Error();
  return cmd;
}
function slotFor(view: View) {
  return [
    "hua.delivery.v1",
    "actorID" in view
      ? "staff." + view.actorID
      : "customer." + view.customerID + "." + view.sessionBinding,
    view.caseID,
  ].join(".");
}
export function useDelivery(caseID: number, identity: number, staff: boolean) {
  const base = staff ? "/api/business/delivery" : "/api/business/customer/delivery";
  const path = base + "/workspace?caseID=" + caseID;
  const [view, setView] = useState<View>(),
    [busy, setBusy] = useState(false),
    [choice, setChoice] = useState<Choice>(),
    [notice, setNotice] = useState<Notice>(),
    [pending, setPending] = useState<Pending>();
  const sequence = useRef(0),
    writing = useRef(false);
  useEffect(() => {
    function invalidate() {
      sequence.current++;
      setView(undefined);
      setChoice(undefined);
      setPending(undefined);
      setBusy(false);
      setNotice(undefined);
    }
    function hide() {
      if (document.hidden && !writing.current) invalidate();
    }
    window.addEventListener("blur", invalidate);
    window.addEventListener("pagehide", invalidate);
    document.addEventListener("visibilitychange", hide);
    return () => {
      sequence.current++;
      window.removeEventListener("blur", invalidate);
      window.removeEventListener("pagehide", invalidate);
      document.removeEventListener("visibilitychange", hide);
    };
  }, []);
  async function read(prior?: View) {
    const response = await fetch(path, { cache: "no-store", headers: sessionHeaders(prior) });
    if ([401, 403, 404].includes(response.status)) throw new Denied();
    if (!response.ok) throw Error();
    const next: View = await response.json();
    if (
      next.caseID !== caseID ||
      (staff
        ? !("actorID" in next) || next.actorID !== identity
        : !("customerID" in next) || next.customerID !== identity)
    )
      throw new Denied();
    if ("customerID" in next) {
      // A delayed body may have crossed a logout or grant revocation in another tab.
      const check = await fetch(path + "&verify=1", {
        cache: "no-store",
        headers: sessionHeaders(next),
      });
      if (!check.ok) throw new Denied();
      const access = await check.json();
      if (
        access.customerID !== identity ||
        (next.canDecide && !access.authorized) ||
        (next.canConfirm && !access.canConfirm)
      )
        throw new Denied();
    } else {
      const check = await fetch(base + "?caseID=" + caseID, {
        cache: "no-store",
        headers: { "X-Delivery-Actor": String(identity) },
      });
      if (!check.ok) throw new Denied();
      const state = await check.json();
      if (
        state.caseID !== caseID ||
        state.caseRevision !== next.caseRevision ||
        (next.state !== "review" && state.state !== next.state)
      )
        throw new Denied();
    }
    return next;
  }
  async function open(select?: (v: View) => Choice | undefined, message?: Notice) {
    if (writing.current) return;
    const stamp = ++sequence.current;
    setChoice(undefined);
    setView(undefined);
    setPending(undefined);
    setNotice(undefined);
    setBusy(true);
    try {
      const next = await read(view);
      if (stamp !== sequence.current) return;
      const slot = slotFor(next);
      let body;
      try {
        if ("customerID" in next && !retainCustomerDeliveries(next.customerID, next.sessionBinding))
          throw Error();
        body = sessionStorage.getItem(slot);
        if (body) validateBody(body, next);
      } catch {
        setNotice("storage");
        return;
      }
      setView(next);
      if (body) setPending({ slot, body });
      else if (select) {
        const fresh = select(next);
        if (!fresh || JSON.stringify(next) !== JSON.stringify(view)) setNotice("conflict");
        else setChoice(fresh);
      } else setNotice(message);
    } catch (error) {
      if (stamp === sequence.current) setNotice(error instanceof Denied ? "denied" : "unavailable");
    } finally {
      if (stamp === sequence.current) setBusy(false);
    }
  }
  async function submit(reason?: string) {
    if (!view || writing.current || busy || (!pending && !choice)) return;
    const stamp = ++sequence.current;
    const slot = slotFor(view);
    let body: string;
    let cmd;
    try {
      if (pending) {
        body = pending.body;
        if (pending.slot !== slot || sessionStorage.getItem(slot) !== body) throw Error();
      } else {
        if (sessionStorage.getItem(slot) !== null) throw Error();
        body = JSON.stringify({
          ...choice!.intent,
          ...(choice!.reason ? { reason: reason?.trim() } : {}),
          operationKey: crypto.randomUUID(),
        });
        sessionStorage.setItem(slot, body);
      }
      cmd = validateBody(body, view);
    } catch {
      setNotice("storage");
      setChoice(undefined);
      return;
    }
    setBusy(true);
    writing.current = true;
    setChoice(undefined);
    setNotice(undefined);
    setPending({ slot, body });
    let message: Notice | undefined;
    try {
      const amendment = cmd.protocol === "delivery-amendment-confirm-v1";
      const r = await fetch(base + (amendment ? "/workspace" : ""), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...sessionHeaders(view) },
        body,
        redirect: "error",
      });
      if (r.ok) {
        const receipt = await r.json();
        if (
          staff
            ? !Number.isSafeInteger(receipt.batchID) || !Number.isSafeInteger(receipt.eventID)
            : receipt.caseID !== caseID ||
              (amendment ? receipt.amendmentID !== cmd.amendmentID : receipt.itemID !== cmd.itemID)
        )
          throw Error();
        message = "saved";
      } else if (r.status === 409) message = "conflict";
      else if (r.status === 400) message = "invalid";
      else if ([401, 403, 404].includes(r.status)) {
        // A rejected first attempt has no receipt. A denied replay cannot disprove an earlier commit.
        if (pending) throw new Denied();
        message = "denied";
      } else throw Error();
      if (sessionStorage.getItem(slot) === body) sessionStorage.removeItem(slot);
      if (message === "denied" && stamp === sequence.current) {
        writing.current = false;
        await open(undefined, "denied");
        return;
      }
    } catch (error) {
      if (stamp !== sequence.current) return;
      setView(undefined);
      setPending(undefined);
      message = error instanceof Denied ? "denied" : "pending";
    } finally {
      writing.current = false;
      if (stamp === sequence.current) setBusy(false);
    }
    if (stamp !== sequence.current) return;
    if (message === "denied") {
      setNotice(message);
      return;
    }
    await open(undefined, message);
  }
  return { view, busy, choice, notice, pending, open, submit, cancel: () => setChoice(undefined) };
}
