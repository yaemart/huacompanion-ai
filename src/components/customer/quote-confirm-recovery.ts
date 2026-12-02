import {
  quoteConfirmDraft,
  restoreQuoteConfirmDraft,
  quoteConfirmReceipt,
  quoteConfirmStorageKey,
  type QuoteConfirmTarget,
  type QuoteConfirmDraft,
} from "./quote-confirm-draft.ts";
export function quoteConfirmationRecovery(o: {
  customerID: number;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  request: (url: string, init?: RequestInit) => Promise<Response>;
  changed?: () => void;
  expired?: () => void;
  unavailable?: (caseID: number) => void;
}) {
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
      if (o.storage.getItem(quoteConfirmStorageKey) === raw) return true;
    } catch {}
    return fail();
  }
  function write(d: QuoteConfirmDraft) {
    try {
      if (!matches()) return false;
      d = { ...d, revision: (saved?.revision ?? -1) + 1 };
      if (!Number.isSafeInteger(d.revision)) return fail();
      const next = JSON.stringify(d);
      o.storage.setItem(quoteConfirmStorageKey, next);
      if (o.storage.getItem(quoteConfirmStorageKey) !== next) return fail();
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
      o.storage.removeItem(quoteConfirmStorageKey);
      if (o.storage.getItem(quoteConfirmStorageKey) !== null) return fail();
      raw = null;
      saved = undefined;
      return true;
    } catch {
      return fail();
    }
  }
  try {
    raw = o.storage.getItem(quoteConfirmStorageKey);
    saved = restoreQuoteConfirmDraft(raw);
    if (raw !== null && (!saved || saved.customerID !== o.customerID)) blocked = true;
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
    write({ ...d, state: "unknown" });
    verified = false;
    try {
      o.unavailable?.(d.caseID);
    } catch {}
  }
  async function scope(stamp: number, original: QuoteConfirmDraft) {
    for (let page = 1; ; page++) {
      const r = await o.request(
        "/api/business/customer?resource=quotes&caseID=" +
          original.caseID +
          "&expectedCustomerID=" +
          o.customerID +
          "&limit=100&page=" +
          page,
        { cache: "no-store" },
      );
      if (!current(stamp) || !matches()) return false;
      if (r.status === 401 || r.status === 403) {
        expire();
        return false;
      }
      if (r.status === 404) {
        unavailable(original);
        return false;
      }
      if (r.status !== 200) return false;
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
      if (d.docs.some((q) => q && typeof q === "object" && q.id === original.quoteID)) return true;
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
    if (!current(stamp) || !matches()) return false;
    if (r.status === 401 || r.status === 403) {
      expire();
      return false;
    }
    if (r.status !== 200) return false;
    const d: unknown = await r.json();
    if (!current(stamp) || !matches()) return false;
    if (!d || typeof d !== "object" || !("authenticated" in d)) return false;
    if (d.authenticated === false) expire();
    if (d.authenticated !== true) return false;
    if (
      !("customerID" in d) ||
      d.customerID !== o.customerID ||
      !("track" in d) ||
      d.track !== "v1"
    )
      return fail();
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
    verified = false;
    if (!write(saved)) return false;
    busy = true;
    const stamp = ++generation,
      original = saved;
    emit();
    try {
      if (!(await identity(stamp)) || !current(stamp) || !matches()) return false;
      if (!write({ ...original, state: "pending" })) return false;
      const r = await o.request("/api/business/customer", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: original.body,
      });
      if (!current(stamp) || !matches()) return false;
      if (r.status === 401 || r.status === 403) {
        expire();
        return false;
      }
      if (r.status === 404) {
        unavailable(original);
        return false;
      }
      if (r.status === 200) {
        const result: unknown = await r.json();
        if (!current(stamp) || !matches()) return false;
        if (quoteConfirmReceipt(result, original)) return remove();
      }
      write({
        ...original,
        state: r.status === 409 && original.state !== "unknown" ? "conflict" : "unknown",
      });
      return false;
    } catch {
      if (current(stamp) && matches()) write({ ...original, state: "unknown" });
      return false;
    } finally {
      busy = false;
      emit();
    }
  }
  async function start(target: QuoteConfirmTarget, consent: boolean) {
    if (
      consent !== true ||
      dead ||
      !visible ||
      busy ||
      blocked ||
      !matches() ||
      raw !== null ||
      target.customerID !== o.customerID
    )
      return false;
    try {
      verified = false;
      if (!write(quoteConfirmDraft(target, crypto.randomUUID()))) return false;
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
    start,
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
        owned = !blocked && o.storage.getItem(quoteConfirmStorageKey) === raw;
      } catch {}
      return {
        busy,
        blocked,
        locked: blocked || raw !== null,
        draft:
          owned && verified && visible && !dead && saved ? Object.freeze({ ...saved }) : undefined,
        state: saved?.state ?? "idle",
      };
    },
  };
}
