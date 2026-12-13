export const staffQuoteSlot = "hua-staff-quote-v3-intent:v1";
export type StaffQuoteProof = {
  actorID: number;
  teamID: number;
  caseID: number;
  action: string;
  operationKey: string;
  digest: string;
  seal: string;
};
type Saved = StaffQuoteProof & {
  protocol: "quote-v3";
  body: string;
  attempt: number;
  state: "pending" | "unknown";
};
type Options = {
  actorID: number;
  caseID: number;
  teamID: number;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  verify: (body: string, team: number, signal: AbortSignal) => Promise<StaffQuoteProof>;
  request: typeof fetch;
  changed?: () => void;
};
const integer = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0;
const proofKeys = [
  "actorID",
  "teamID",
  "caseID",
  "action",
  "operationKey",
  "digest",
  "seal",
] as const;
export function savedStaffQuote(raw: string): Saved {
  const d = JSON.parse(raw);
  if (
    !d ||
    JSON.stringify(d) !== raw ||
    Object.keys(d).length !== 11 ||
    ![...proofKeys, "protocol", "body", "attempt", "state"].every((k) => Object.hasOwn(d, k)) ||
    d.protocol !== "quote-v3" ||
    !integer(d.actorID) ||
    !integer(d.teamID) ||
    !integer(d.caseID) ||
    !integer(d.attempt) ||
    !["pending", "unknown"].includes(d.state) ||
    typeof d.body !== "string" ||
    d.body.length > 1_000_000 ||
    ![d.digest, d.seal].every((v) => typeof v === "string" && /^[a-f0-9]{64}$/.test(v))
  )
    throw Error("Invalid recovery record");
  const b = JSON.parse(d.body);
  if (
    b.protocol !== d.protocol ||
    b.expectedActorID !== d.actorID ||
    b.caseID !== d.caseID ||
    b.action !== d.action ||
    typeof b.operationKey !== "string" ||
    b.operationKey.toLowerCase() !== d.operationKey
  )
    throw Error("Invalid recovery binding");
  return d;
}
function receipt(r: Record<string, unknown>, d: Saved) {
  const b = JSON.parse(d.body);
  return (
    r &&
    Object.keys(r).every((k) =>
      ["case", "quote", "quoteRevision", "eventID", "duplicate"].includes(k),
    ) &&
    r.case === d.caseID &&
    integer(r.eventID) &&
    (!Object.hasOwn(r, "duplicate") || r.duplicate === true) &&
    (d.action === "stage"
      ? r.quote === null && r.quoteRevision === null
      : integer(r.quote) &&
        integer(r.quoteRevision) &&
        (d.action === "quote" || r.quote === b.quote))
  );
}
export function createStaffQuoteV3Recovery(o: Options) {
  let view: { phase: string; body?: string } = { phase: "idle" };
  let active: AbortController | undefined,
    disposed = false;
  let retained: string | null = null;
  let hidden = false;
  const set = (phase: string, body?: string) => {
    view = { phase, body };
    o.changed?.();
  };
  const hide = () => {
    hidden = true;
    active?.abort();
    active = undefined;
    set("hidden");
  };
  async function run(mode: "submit" | "check" | "retry", input?: string) {
    if (disposed || active || (hidden && mode !== "check")) return false;
    hidden = false;
    const controller = new AbortController();
    active = controller;
    let raw: string | null = null,
      pending: Saved | undefined;
    const current = () => !controller.signal.aborted && o.storage.getItem(staffQuoteSlot) === raw;
    function replace(value: Saved | null) {
      if (!current()) throw Error("Recovery changed");
      const next = value && JSON.stringify(value);
      // Keep the original in memory until its replacement or removal is observed.
      retained = raw ?? next;
      if (next === null) o.storage.removeItem(staffQuoteSlot);
      else o.storage.setItem(staffQuoteSlot, next);
      if (o.storage.getItem(staffQuoteSlot) !== next) throw Error("Recovery storage unavailable");
      raw = next;
      retained = next;
    }
    try {
      raw = o.storage.getItem(staffQuoteSlot);
      if (retained !== null && retained !== raw) throw Error("Original record unavailable");
      retained = raw;
      if (raw === null && mode !== "submit") {
        set("idle");
        return mode === "check";
      }
      const d = raw === null ? undefined : savedStaffQuote(raw);
      if (d && mode === "submit") return false;
      if (d && (d.actorID !== o.actorID || d.caseID !== o.caseID || d.teamID !== o.teamID)) {
        set("other");
        return false;
      }
      set("checking");
      const body = d?.body ?? input!;
      const b = JSON.parse(body);
      if (b.expectedActorID !== o.actorID || b.caseID !== o.caseID) throw Error("Wrong target");
      const proof = await o.verify(body, o.teamID, controller.signal);
      if (
        !current() ||
        proof.teamID !== o.teamID ||
        (d && !proofKeys.every((k) => d[k] === proof[k]))
      )
        throw Error("Recovery changed");
      const record: Saved = {
        ...proof,
        protocol: "quote-v3",
        body,
        attempt: (d?.attempt ?? 0) + 1,
        state: "pending",
      };
      savedStaffQuote(JSON.stringify(record));
      if (mode === "check") {
        set("ready", body);
        return true;
      }
      replace(record);
      pending = record;
      set("sending");
      const r = await o.request("/api/business/quotes-v3", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        signal: controller.signal,
        headers: { "Content-Type": "application/json", "X-Quote-Team": String(record.teamID) },
        body,
      });
      if (!current()) throw Error("Late reply");
      if (
        !d &&
        [400, 409].includes(r.status) &&
        r.headers.get("X-Quote-Outcome") === "not-applied"
      ) {
        replace(null);
        set("rejected");
        return false;
      }
      if (
        r.status !== 200 ||
        r.headers.get("X-Quote-Key") !== record.operationKey ||
        !receipt(await r.json(), record)
      )
        throw Error("Unconfirmed result");
      replace(null);
      set("settled");
      return true;
    } catch {
      if (!controller.signal.aborted) {
        if (pending) {
          try {
            replace({ ...pending, state: "unknown" });
          } catch {
            set("blocked");
            return false;
          }
        }
        set(pending ? "unknown" : "blocked");
      }
      return false;
    } finally {
      if (active === controller) active = undefined;
    }
  }
  return {
    submit: (body: string) => run("submit", body),
    check: () => run("check"),
    retry: () => run("retry"),
    snapshot: () => {
      try {
        if (!view.body || o.storage.getItem(staffQuoteSlot) === retained) return { ...view };
      } catch {
        /* A storage refusal withdraws the preview. */
      }
      return { phase: "blocked", body: undefined };
    },
    hide,
    dispose: () => {
      disposed = true;
      hide();
    },
  };
}
