import {
  quoteConfirmDraft,
  quoteAnonymous,
  restoreQuoteConfirmDraft,
  quoteConfirmReceipt,
  quoteConfirmStorageKey,
  type QuoteConfirmTarget,
  type QuoteConfirmDraft,
} from "./quote-confirm-draft.ts";
import { quoteConfirmationSessionHeader } from "../../lib/quote-v3-types.ts";
import { quoteV3CustomerStorageKey, type QuoteV3CustomerTarget } from "./quote-v3/draft.ts";
import { quoteV3PendingCoordinator } from "./quote-v3/coordinator.ts";
import type { QuoteV3RecoveryProtocol } from "./quote-v3/recovery.ts";

export type QuoteRecoveryOptions = {
  customerID: number;
  track?: "legacy";
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  request: (url: string, init?: RequestInit) => Promise<Response>;
  changed?: () => void;
  expired?: () => void;
  invalid?: () => void;
  unavailable?: (caseID: number) => void;
};
export function quoteConfirmationRecovery(
  o: QuoteRecoveryOptions,
  format3?: QuoteV3RecoveryProtocol,
) {
  let slot = quoteConfirmStorageKey;
  const peer = () =>
    slot === quoteConfirmStorageKey ? quoteV3CustomerStorageKey : quoteConfirmStorageKey;
  function ownsSlots() {
    return o.storage.getItem(slot) === raw && o.storage.getItem(peer()) === null;
  }
  let raw: string | null = null,
    saved: QuoteConfirmDraft | undefined;
  let blocked = false,
    verified = false,
    visible = true,
    dead = false,
    busy = false,
    generation = 0;
  const emit = () => {
    if (dead) return;
    try {
      o.changed?.();
    } catch {}
  };
  function fail() {
    blocked = true;
    verified = false;
    emit();
    return false;
  }
  function matches() {
    try {
      if (ownsSlots()) return true;
    } catch {}
    return fail();
  }
  function write(d: QuoteConfirmDraft) {
    try {
      if (!matches()) return false;
      d = { ...d, revision: (saved?.revision ?? -1) + 1 };
      if (!Number.isSafeInteger(d.revision)) return fail();
      const next = JSON.stringify(d);
      o.storage.setItem(slot, next);
      if (o.storage.getItem(slot) !== next || o.storage.getItem(peer()) !== null) return fail();
      raw = next;
      saved = d;
      return true;
    } catch {
      return fail();
    }
  }
  function remove() {
    try {
      if (!matches() || !saved || saved.customerID !== o.customerID) return false;
      o.storage.removeItem(slot);
      if (o.storage.getItem(slot) !== null) return fail();
      raw = null;
      saved = undefined;
      return true;
    } catch {
      return fail();
    }
  }
  try {
    const v1 = o.storage.getItem(quoteConfirmStorageKey);
    const v2 = o.storage.getItem(quoteV3CustomerStorageKey);
    const owner = quoteV3PendingCoordinator(v1, v2);
    if (owner === "blocked") blocked = true;
    if (owner === "v2") slot = quoteV3CustomerStorageKey;
    raw = owner === "v2" ? v2 : v1;
    saved = owner === "v2" ? format3?.restore(raw) : restoreQuoteConfirmDraft(raw);
    if (raw !== null && (!saved || saved.customerID !== o.customerID || saved.track !== o.track))
      blocked = true;
  } catch {
    blocked = true;
  }
  const current = (stamp: number) => !dead && visible && stamp === generation;
  function expire() {
    remove();
    generation++;
    verified = false;
    visible = false;
    try {
      o.expired?.();
    } catch {}
    emit();
  }
  function unavailable(d: QuoteConfirmDraft) {
    if (slot !== quoteV3CustomerStorageKey || d.state !== "conflict")
      write({ ...d, state: "unknown" });
    verified = false;
    try {
      o.unavailable?.(d.caseID);
    } catch {}
  }
  function replaced() {
    try {
      return o.storage.getItem(slot) !== raw;
    } catch {
      // A current native refusal still withdraws access when storage is unreadable.
      return false;
    }
  }
  function refused(status: number) {
    if (![401, 403, 404].includes(status)) return false;
    if (replaced()) {
      fail();
      return true;
    }
    if (status === 404) {
      if (saved) unavailable(saved);
    } else expire();
    return true;
  }
  function invalid() {
    if (replaced()) return fail();
    try {
      o.invalid?.();
    } catch {}
    return fail();
  }
  async function scope(stamp: number, original: QuoteConfirmDraft) {
    const frozen = "expectedQuoteFingerprint" in original;
    const matchesQuote = (q: unknown) =>
      !!q &&
      typeof q === "object" &&
      "id" in q &&
      q.id === original.quoteID &&
      (!frozen ||
        ("lineFormat" in q &&
          q.lineFormat === 3 &&
          "serviceCase" in q &&
          q.serviceCase === original.caseID &&
          "contractFingerprint" in q &&
          q.contractFingerprint === original.expectedQuoteFingerprint));
    const binding = "sessionBinding" in original ? original.sessionBinding : undefined;
    const options: RequestInit = {
      cache: "no-store",
      ...(frozen && { headers: { [quoteConfirmationSessionHeader]: "read" } }),
    };
    function sameSession(r: Response) {
      if (!frozen) return true;
      const currentBinding = r.headers.get(quoteConfirmationSessionHeader);
      if (!currentBinding || !/^[a-f0-9]{64}$/.test(currentBinding)) return fail();
      if (binding === currentBinding) return true;
      remove();
      return false;
    }
    if (o.track === "legacy") {
      const r = await o.request(
        "/api/business/customer?expectedCustomerID=" + o.customerID,
        options,
      );
      if (!current(stamp) || refused(r.status) || !matches() || r.status !== 200 || !sameSession(r))
        return false;
      const d: { cases?: { id?: unknown; quotes?: unknown }[] } | null = await r.json();
      if (!current(stamp) || !matches() || !Array.isArray(d?.cases)) return false;
      const c = d.cases.find((c) => c && c.id === original.caseID);
      if (Array.isArray(c?.quotes) && c.quotes.some(matchesQuote)) return true;
      unavailable(original);
      return false;
    }
    for (let page = 1; ; page++) {
      const r = await o.request(
        "/api/business/customer?resource=quotes&caseID=" +
          original.caseID +
          "&expectedCustomerID=" +
          o.customerID +
          "&limit=100&page=" +
          page,
        options,
      );
      if (!current(stamp) || refused(r.status) || !matches()) return false;
      if (r.status !== 200 || !sameSession(r)) return false;
      const d: unknown = await r.json();
      if (!current(stamp) || !matches()) return false;
      if (
        !d ||
        typeof d !== "object" ||
        !("docs" in d) ||
        !Array.isArray(d.docs) ||
        !("page" in d) ||
        d.page !== page ||
        !("hasMore" in d) ||
        typeof d.hasMore !== "boolean" ||
        !("totalDocs" in d) ||
        typeof d.totalDocs !== "number" ||
        !Number.isSafeInteger(d.totalDocs) ||
        d.totalDocs < 0 ||
        d.hasMore !== page * 100 < d.totalDocs ||
        d.docs.length !== Math.min(100, Math.max(0, d.totalDocs - (page - 1) * 100))
      )
        return false;
      if (d.docs.some(matchesQuote)) return true;
      if (!d.hasMore) {
        unavailable(original);
        return false;
      }
    }
  }
  async function identity(stamp: number) {
    verified = false;
    const r = await o.request("/api/customer?expectedCustomerID=" + o.customerID, {
      cache: "no-store",
    });
    if (!current(stamp) || refused(r.status)) return false;
    if (r.status !== 200) return false;
    const d: unknown = await r.json();
    if (!current(stamp)) return false;
    if (quoteAnonymous(d)) {
      refused(401);
      return false;
    }
    if (!d || typeof d !== "object") return false;
    const authenticated = "authenticated" in d ? d.authenticated : undefined;
    if (
      authenticated !== true &&
      !(
        o.track === "legacy" &&
        authenticated === undefined &&
        "email" in d &&
        typeof d.email === "string" &&
        d.email
      )
    )
      return false;
    if (
      !("customerID" in d) ||
      d.customerID !== o.customerID ||
      !("track" in d) ||
      d.track !== (o.track ?? "v1")
    )
      return invalid();
    if (!matches()) return false;
    if (saved && !(await scope(stamp, saved))) return false;
    if (!current(stamp) || !matches()) return false;
    verified = true;
    emit();
    return true;
  }
  async function check() {
    if (dead || !visible || busy || blocked || !matches()) return false;
    busy = true;
    const stamp = ++generation;
    try {
      return await identity(stamp);
    } catch {
      return false;
    } finally {
      busy = false;
      emit();
    }
  }
  async function retry() {
    if (dead || !visible || busy || blocked || !saved || !matches()) return false;
    if (slot === quoteV3CustomerStorageKey && saved.state === "conflict") return false;
    verified = false;
    if (!write(saved)) return false;
    busy = true;
    const stamp = ++generation,
      original = saved;
    emit();
    try {
      if (!(await identity(stamp)) || !current(stamp) || !matches()) return false;
      if (!write({ ...original, state: "pending" })) return false;
      const r = await o.request(
        slot === quoteV3CustomerStorageKey
          ? "/api/business/customer/quote-v3"
          : "/api/business/customer",
        {
          method: "POST",
          cache: "no-store",
          headers: {
            "Content-Type": "application/json",
            ...("sessionBinding" in original &&
              typeof original.sessionBinding === "string" && {
                [quoteConfirmationSessionHeader]: original.sessionBinding,
              }),
          },
          body: original.body,
        },
      );
      if (!current(stamp)) return false;
      if (slot === quoteV3CustomerStorageKey && (r.status === 401 || r.status === 403)) {
        if (write({ ...original, state: "unknown" })) await identity(stamp);
        return false;
      }
      if (refused(r.status) || !matches()) return false;
      if (r.status === 200) {
        const result: unknown = await r.json();
        if (!current(stamp) || !matches()) return false;
        if (quoteConfirmReceipt(result, original)) return remove();
      }
      const conflict =
        slot === quoteV3CustomerStorageKey && format3
          ? await format3.conflict(r)
          : r.status === 409 && original.state !== "unknown";
      if (current(stamp) && matches())
        write({ ...original, state: conflict ? "conflict" : "unknown" });
      return false;
    } catch {
      if (current(stamp) && matches()) write({ ...original, state: "unknown" });
      return false;
    } finally {
      busy = false;
      emit();
    }
  }
  async function begin(
    target: QuoteConfirmTarget,
    consent: boolean,
    key: string,
    draft: () => QuoteConfirmDraft,
  ) {
    if (
      consent !== true ||
      dead ||
      !visible ||
      busy ||
      blocked ||
      !matches() ||
      raw !== null ||
      target.customerID !== o.customerID ||
      target.track !== o.track
    )
      return false;
    try {
      verified = false;
      slot = key;
      if (!write(draft())) return false;
    } catch {
      return false;
    }
    return retry();
  }
  function hide() {
    generation++;
    visible = false;
    verified = false;
    if (saved?.state === "pending" && !blocked) write({ ...saved, state: "unknown" });
    emit();
  }
  return {
    start: (target: QuoteConfirmTarget, consent: boolean) =>
      begin(target, consent, quoteConfirmStorageKey, () =>
        quoteConfirmDraft(target, crypto.randomUUID()),
      ),
    submit: (target: QuoteV3CustomerTarget, consent: boolean) =>
      format3
        ? begin(target, consent, quoteV3CustomerStorageKey, () =>
            format3.draft(target, crypto.randomUUID()),
          )
        : Promise.resolve(false),
    retry,
    check,
    reviewConflict: () => {
      if (dead || !visible || busy || !verified || saved?.state !== "conflict" || !matches())
        return false;
      if (!remove()) return false;
      verified = false;
      emit();
      return true;
    },
    hide,
    show: () => {
      if (!dead) {
        visible = true;
        emit();
      }
    },
    dispose: (clear = false) => {
      hide();
      if (clear && !blocked) remove();
      dead = true;
    },
    snapshot: () => {
      let owned = false;
      try {
        owned = !blocked && ownsSlots();
      } catch {}
      return {
        busy,
        blocked: blocked || !owned,
        locked: !owned || raw !== null,
        format3: slot === quoteV3CustomerStorageKey,
        draft:
          owned && verified && visible && !dead && saved ? Object.freeze({ ...saved }) : undefined,
        state: saved?.state ?? "idle",
      };
    },
  };
}
