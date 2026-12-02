import { parseImportedPreview, type ImportedPreview } from "./imported-revoke.ts";
import { parseCutoverPreview } from "./cutover-preview.ts";
import {
  cutoverIntegrity,
  buildCutoverIntent,
  cutoverRetry,
  type CutoverSnapshot,
} from "./cutover-draft.ts";
import type { AccessTarget } from "../../lib/customer-access.ts";
import {
  beginAccessDraft,
  restoreAccessDraft,
  settleAccessDraft,
  validAccessReceipt,
  type AccessDraft,
  type ExpectedAccessReceipt,
} from "./access-draft.ts";
export const accessRecoveryKey = "hua.customer.access-draft";
export type RecoverySnapshot = {
  canRetry: boolean;
  confirmation?: number;
  confirmedKey?: string;
  locked: boolean;
  busy: boolean;
  draft?: AccessDraft;
  originalTarget?: AccessTarget;
  message: string;
};
export function createAccessRecovery(options: {
  staffID: number;
  storage: Pick<Storage, "getItem" | "setItem" | "removeItem">;
  request: (url: string, init?: RequestInit) => Promise<Response>;
  changed: (snapshot: RecoverySnapshot) => void;
  expired: () => void;
  unavailable?: (target: AccessTarget) => void;
}) {
  const { staffID, storage, request, changed, expired } = options;
  let saved: AccessDraft | undefined, target: AccessTarget | undefined;
  let ready = false,
    visible = true,
    verified = false,
    busy = false,
    dead = false,
    denied = false,
    retryAllowed = false,
    preparing = false;
  let currentCutover: ReturnType<typeof parseCutoverPreview>;
  let currentImported: ImportedPreview | undefined;
  let generation = 0,
    controller: AbortController | undefined,
    message = "";
  let refreshPending = false;
  let confirmation = 0;
  let confirmedKey: string | undefined;
  function readonlyLegacy() {
    return !!saved && !saved.cutover && JSON.parse(saved.body).action === "apply-cutover";
  }
  function snapshot(): RecoverySnapshot {
    return {
      canRetry:
        ready && verified && retryAllowed && visible && !busy && !preparing && !dead && !denied,
      confirmation,
      confirmedKey,
      originalTarget: visible && !dead && !denied && saved ? { ...saved.target } : undefined,
      locked:
        !ready || busy || preparing || (!!saved && (saved.state !== "editing" || readonlyLegacy())),
      busy: busy || preparing,
      draft: visible && verified && !dead ? saved : undefined,
      message,
    };
  }
  function emit() {
    if (!dead) changed(snapshot());
  }
  function fail(text = "无法安全使用本机会话存储，请保留记录并恢复存储后刷新。") {
    ready = false;
    verified = false;
    message = text;
    emit();
  }
  function persist(next: AccessDraft | undefined) {
    try {
      if (next) storage.setItem(accessRecoveryKey, JSON.stringify(next));
      else storage.removeItem(accessRecoveryKey);
      saved = next;
      return true;
    } catch {
      fail();
      return false;
    }
  }
  function hide(preserveTarget = false) {
    refreshPending = false;
    ready = false;
    visible = preserveTarget === true;
    verified = false;
    retryAllowed = false;
    currentCutover = undefined;
    currentImported = undefined;
    generation++;
    controller?.abort();
    emit();
  }
  function sameRecord(original: AccessDraft, missing = false, state = false) {
    const raw = storage.getItem(accessRecoveryKey);
    if (raw === null) return missing;
    const current = JSON.parse(raw);
    return (
      current?.staffID === staffID &&
      current?.customerID === original.customerID &&
      current?.target?.kind === original.target.kind &&
      current?.target?.id === original.target.id &&
      (!state || current?.state === original.state) &&
      current?.cutoverSeal === original.cutoverSeal &&
      JSON.stringify(current?.cutover) === JSON.stringify(original.cutover) &&
      JSON.stringify(current?.imported) === JSON.stringify(original.imported) &&
      JSON.stringify(current?.expectedReceipt) === JSON.stringify(original.expectedReceipt) &&
      current?.operationKey === original.operationKey &&
      current?.body === original.body
    );
  }
  function forbidden(original?: AccessDraft) {
    hide();
    denied = true;
    verified = false;
    saved = undefined;
    try {
      if (original && sameRecord(original, true)) storage.removeItem(accessRecoveryKey);
    } catch {}
    ready = false;
    message = "登录身份已失效，请刷新页面重新登录。";
    emit();
    expired();
  }
  async function load(nextTarget?: AccessTarget) {
    const previous = saved;
    hide();
    if (dead || denied) return;
    visible = true;
    target = nextTarget ? { ...nextTarget } : undefined;
    ready = false;
    message = "";
    emit();
    let raw: string | null;
    try {
      raw = storage.getItem(accessRecoveryKey);
      if (raw === null && previous) raw = JSON.stringify({ ...previous, state: "unknown" });
      if (raw === null) {
        saved = undefined;
        ready = true;
        emit();
        return;
      }
      const meta = JSON.parse(raw);
      if (
        !meta ||
        typeof meta.staffID !== "number" ||
        !Number.isSafeInteger(meta.staffID) ||
        meta.staffID < 1 ||
        meta.staffID > 2147483647
      )
        throw Error("invalid cache");
      if (meta.staffID !== staffID) {
        ready = persist(undefined);
        emit();
        return;
      }
      const restored = restoreAccessDraft(raw, staffID, meta.target);
      if (!restored) throw Error("invalid cache");
      saved = restored;
      if (!target || target.kind !== restored.target.kind || target.id !== restored.target.id) {
        fail("恢复记录与当前目标不符；请返回原授权目标核对。");
        return;
      }
      if (!persist(restored)) return;
    } catch {
      fail();
      return;
    }
    const original = saved!;
    const stamp = generation;
    controller = new AbortController();
    const body = JSON.parse(original.body);
    const query = new URLSearchParams({
      resource: "grants",
      customerID: String(original.customerID),
      expectedActorID: String(staffID),
    });
    {
      query.set("targetKind", original.target.kind);
      query.set("targetID", String(original.target.id));
    }
    try {
      if (
        (original.cutover || original.imported) &&
        (!original.cutoverSeal || original.cutoverSeal !== (await cutoverIntegrity(original)))
      )
        throw Error("cutover integrity unavailable");
      if (stamp !== generation || dead || !visible) return;
      const r = await request("/api/customer/access?" + query, {
        cache: "no-store",
        signal: controller.signal,
      });
      if (stamp !== generation || dead || !visible) return;
      if (r.status === 401 || r.status === 403) {
        forbidden(original);
        return;
      }
      if (r.status === 404) options.unavailable?.(original.target);
      if (!r.ok) throw Error("scope unavailable");
      const value: unknown = await r.json();
      if (stamp !== generation || dead || !visible) return;
      if (!value || typeof value !== "object" || !("docs" in value) || !Array.isArray(value.docs))
        throw Error("invalid scope response");
      retryAllowed = true;
      if (original.imported) {
        const q = new URLSearchParams({
          resource: "imported-link-preview",
          customerID: String(original.customerID),
          legacyLinkID: String(original.imported.legacyLinkID),
          expectedActorID: String(staffID),
        });
        const r = await request("/api/customer/access?" + q, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (stamp !== generation || dead || !visible) return;
        if (r.status === 401 || r.status === 403) return forbidden(original);
        if (!r.ok) throw Error("group scope unavailable");
        const p = parseImportedPreview(await r.json(), original.customerID);
        if (stamp !== generation || dead || !visible) return;
        if (!p || p.legacyLinkID !== original.imported.legacyLinkID)
          throw Error("invalid group scope");
        currentImported = p;
        retryAllowed =
          p.expectedDigest === original.imported.expectedDigest
            ? JSON.stringify(p) === JSON.stringify(original.imported)
            : original.state === "unknown";
      }
      if (body.action === "apply-cutover") {
        const previewQuery = new URLSearchParams({
          resource: "cutover-preview",
          customerID: String(original.customerID),
          expectedActorID: String(staffID),
        });
        const preview = await request("/api/customer/access?" + previewQuery, {
          cache: "no-store",
          signal: controller.signal,
        });
        if (stamp !== generation || dead || !visible) return;
        if (preview.status === 401 || preview.status === 403) {
          forbidden(original);
          return;
        }
        if (preview.status === 404) options.unavailable?.(original.target);
        if (!preview.ok) throw Error("cutover scope unavailable");
        const current = parseCutoverPreview(await preview.json(), original.customerID);
        const allowed = cutoverRetry(
          current,
          original.customerID,
          original.cutover,
          original.state,
        );
        if (stamp !== generation || dead || !visible) return;
        if (allowed === undefined) throw Error("invalid cutover scope response");
        currentCutover = current;
        retryAllowed = allowed;
        if (!original.cutover) message = "缺少原覆盖快照，须人工核对；仅可查看原请求。";
        else if (!allowed) message = "原转换暂不可重试，请重新预检或人工核对。";
      }
      if (!sameRecord(original, false, true)) {
        fail("本机会话记录已变化，请刷新后核对。");
        return;
      }
      ready = true;
      verified = true;
      emit();
    } catch {
      if (stamp === generation && !dead && visible) {
        verified = false;
        message = "原操作身份与范围暂不可核验，请保留记录并安全刷新。";
        emit();
      }
    }
  }
  async function send() {
    if (
      !ready ||
      !verified ||
      !retryAllowed ||
      !visible ||
      busy ||
      preparing ||
      dead ||
      denied ||
      !saved
    )
      return;
    const original = saved;
    try {
      if (!sameRecord(original, !(original.cutover || original.imported), true)) {
        fail("本机会话记录已变化，请刷新后核对。");
        return;
      }
      if (!persist({ ...original, state: "pending" })) return;
    } catch {
      fail();
      return;
    }
    busy = true;
    emit();
    let status: number | undefined,
      receipt = false;
    try {
      const r = await request("/api/customer/access", {
        method: "POST",
        cache: "no-store",
        headers: { "Content-Type": "application/json" },
        body: original.body,
      });
      status = r.status;
      if (status === 404 && !dead) {
        options.unavailable?.(original.target);
        hide();
      }
      if (status !== 401 && status !== 403 && status !== 404)
        receipt = validAccessReceipt(original, await r.json().catch(() => null));
    } catch {}
    try {
      if (dead) return;
      if (status === 401 || status === 403) {
        forbidden(original);
        return;
      }
      if (saved?.operationKey !== original.operationKey || saved.body !== original.body) return;
      if (!sameRecord(original, !(original.cutover || original.imported))) {
        fail("本机会话记录已变化，请刷新后核对。");
        return;
      }
      const stored = storage.getItem(accessRecoveryKey);
      const storedState = stored === null ? undefined : JSON.parse(stored).state;
      if (stored !== null && storedState !== "pending" && storedState !== "unknown") {
        fail("原请求状态已变化，请重新核对。");
        return;
      }
      const basis =
        storedState === "unknown" ? { ...original, state: "unknown" as const } : original;
      const next = settleAccessDraft(basis, status, receipt);
      if (persist(next)) {
        message = next
          ? "操作未获确认；请保留原请求核对或重试。"
          : "授权操作已确认，恢复记录已清除。";
        if (!next) {
          verified = false;
          confirmation++;
          confirmedKey = original.operationKey;
          return status === 200 && receipt;
        }
      }
    } catch {
      fail();
    } finally {
      busy = false;
      if ((refreshPending || (!saved && !ready && visible)) && !dead && !denied) await load(target);
      else emit();
    }
  }
  async function start(
    customerID: number,
    input: Record<string, unknown>,
    expectedReceipt?: ExpectedAccessReceipt,
    cutover?: CutoverSnapshot,
    imported?: ImportedPreview,
  ) {
    if (input.action === "apply-cutover" && !cutover) return false;
    if (
      imported &&
      saved?.imported &&
      imported.customerID === saved.customerID &&
      JSON.stringify(imported) !== JSON.stringify(currentImported)
    )
      return false;
    if (
      !ready ||
      busy ||
      preparing ||
      dead ||
      denied ||
      !visible ||
      !target ||
      (saved && (saved.state !== "editing" || readonlyLegacy()))
    )
      return false;
    if (
      input.action === "apply-cutover" &&
      saved &&
      cutoverRetry(currentCutover, customerID, cutover, "editing") !== true
    )
      return false;
    try {
      if (saved ? !sameRecord(saved, false, true) : storage.getItem(accessRecoveryKey) !== null) {
        fail("本机会话记录已变化，请刷新后核对。");
        return false;
      }
      if (
        saved?.state === "editing" &&
        beginAccessDraft(
          staffID,
          customerID,
          target,
          input,
          saved.operationKey,
          expectedReceipt,
          cutover,
          imported,
        ).body === saved.body
      ) {
        if (
          JSON.stringify(cutover) !== JSON.stringify(saved.cutover) ||
          JSON.stringify(imported) !== JSON.stringify(saved.imported)
        )
          throw Error("原覆盖快照不符");
        verified = true;
        retryAllowed = true;
        return (await send()) === true;
      }
      const next = beginAccessDraft(
        staffID,
        customerID,
        target,
        input,
        crypto.randomUUID(),
        expectedReceipt,
        cutover,
        imported,
      );
      if (next.cutover || next.imported) {
        const prior = saved,
          stamp = generation;
        preparing = true;
        emit();
        try {
          next.cutoverSeal = await cutoverIntegrity(next);
        } finally {
          preparing = false;
        }
        if (
          stamp !== generation ||
          dead ||
          denied ||
          !visible ||
          saved !== prior ||
          (prior ? !sameRecord(prior, false, true) : storage.getItem(accessRecoveryKey) !== null)
        ) {
          fail("原请求或页面已变化，请重新核对。");
          return false;
        }
      }
      if (!restoreAccessDraft(JSON.stringify(next), staffID, target))
        throw Error("原请求超出存储范围");
      if (!persist(next)) return false;
      verified = true;
      retryAllowed = true;
      return (await send()) === true;
    } catch {
      fail("无法保存有效原请求；请重新核对输入。");
      return false;
    }
  }
  return {
    snapshot,
    prepareReload: () => {
      try {
        if (busy || preparing) return false;
        return !saved || (sameRecord(saved, true, true) && persist(saved));
      } catch {
        return false;
      }
    },
    deny: () => {
      if (!dead) forbidden(saved);
    },
    load,
    hide,
    start,
    startCutover: async (
      customerID: number,
      preview: unknown,
      reason: string,
      confirmations: { caseID: number; evidence: string }[],
    ) => {
      try {
        const intent = buildCutoverIntent(staffID, customerID, preview, reason, confirmations);
        return start(customerID, intent.input, undefined, intent.cutover);
      } catch {
        return false;
      }
    },
    retry: send,
    refresh: () => {
      if (!busy) return load(target);
      hide();
      refreshPending = true;
      return Promise.resolve();
    },
    dispose: () => {
      dead = true;
      hide();
    },
  };
}
