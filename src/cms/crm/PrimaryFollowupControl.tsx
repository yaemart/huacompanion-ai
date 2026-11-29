"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { useAuth, useDocumentInfo, useField, useForm, useFormProcessing } from "@payloadcms/ui";
import type { DateFieldClientComponent } from "payload";
import type { readPrimaryFollowup } from "../../server/crm/followup-compat";
import {
  beijingInput,
  beijingUTC,
  primaryBaseline,
  canArrangePrimary,
  primaryImportMessage,
} from "../../lib/crm-primary-control";
import { randomClientID } from "../../lib/client-id";
type Snapshot = Awaited<ReturnType<typeof readPrimaryFollowup>>;
type Pending = { body: string };
export const PrimaryFollowupControl: DateFieldClientComponent = ({ readOnly }) => {
  const info = useDocumentInfo();
  const { user } = useAuth();
  const { setProcessing } = useForm();
  const processing = useFormProcessing();
  const dateField = useField<string | null>({ path: "nextFollowUp" });
  const updatedField = useField<string>({ path: "updatedAt" });
  const historyField = useField({ path: "followUps", disableFormData: true });
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [due, setDue] = useState("");
  const [reason, setReason] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const pending = useRef<Pending | null>(null);
  const running = useRef(false);
  const storageKey = `hua-primary:${user?.id}:${info.id}`;
  const revoke = useCallback(() => {
    pending.current = null;
    sessionStorage.removeItem(storageKey);
    setSnapshot(null);
    setDue("");
    setReason("");
    window.location.assign("/admin/login");
  }, [storageKey]);
  const load = useCallback(async () => {
    const response = await fetch(`/api/crm?action=primaryFollowup&id=${info.id}`, {
      cache: "no-store",
      signal: AbortSignal.timeout(15000),
    });
    if ([401, 403].includes(response.status)) {
      revoke();
      throw Error("员工权限已变化，请重新登录");
    }
    const data = await response.json();
    if (!response.ok) throw Error(data.error || "读取未完成");
    return data as Snapshot;
  }, [info.id, revoke]);
  useEffect(() => {
    if (!info.id || !user?.id) return;
    let active = true;
    try {
      const stored = sessionStorage.getItem(storageKey);
      if (stored) {
        const restored: unknown = JSON.parse(stored);
        if (
          !restored ||
          typeof restored !== "object" ||
          !("body" in restored) ||
          typeof restored.body !== "string"
        )
          throw Error("待核实操作记录异常，请管理员核对");
        pending.current = { body: restored.body };
        setUnknown(true);
        setProcessing(true);
        setMessage("上次提交结果待核实。仅可用原操作重试，其他保存暂时停用。");
      }
      void load()
        .then((s) => {
          if (active) {
            setSnapshot(s);
            setDue(s.nextFollowUp ? beijingInput(s.nextFollowUp) : "");
          }
        })
        .catch((e) => {
          if (active) setMessage(e instanceof Error ? e.message : "读取失败");
        });
    } catch (e) {
      setUnknown(true);
      setProcessing(true);
      setMessage(e instanceof Error ? e.message : "请管理员核对");
    }
    return () => {
      active = false;
    };
  }, [info.id, user?.id, storageKey, load, setProcessing]);
  async function submit(action: string, retry = false) {
    if (running.current || readOnly || !snapshot || (!retry && (processing || unknown))) return;
    running.current = true;
    setBusy(true);
    setProcessing(true);
    setMessage("");
    let confirmed = false;
    try {
      if (!retry) {
        const task = snapshot.currentTask;
        const base = {
          action,
          operationKey: randomClientID(),
          context: snapshot.context,
          expectedSlotRevision: snapshot.slotRevision,
        };
        const input =
          action === "importLegacyFollowups" || action === "undoLegacyFollowupImport"
            ? {
                action,
                operationKey: base.operationKey,
                items: [
                  {
                    inquiryID: Number(info.id),
                    expectedUpdatedAt:
                      snapshot.context.kind === "inquiry" ? snapshot.context.updatedAt : "",
                    expectedSlotRevision: snapshot.slotRevision,
                  },
                ],
              }
            : action === "schedulePrimaryFollowup"
              ? {
                  ...base,
                  title: "咨询主跟进",
                  description: "",
                  dueAt: beijingUTC(due),
                  assigneeID: snapshot.ownerID,
                }
              : {
                  ...base,
                  taskID: task?.id,
                  expectedRevision: task?.revision,
                  ...(action === "postponeFollowup" ? { dueAt: beijingUTC(due), reason } : {}),
                  ...(action === "cancelFollowup" ? { reason } : {}),
                };
        pending.current = { body: JSON.stringify(input) };
        sessionStorage.setItem(storageKey, JSON.stringify(pending.current));
      }
      if (!pending.current) throw Error("未找到原操作，请管理员核实");
      const response = await fetch("/api/crm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: pending.current.body,
        signal: AbortSignal.timeout(15000),
      });
      if ([401, 403].includes(response.status)) {
        confirmed = true;
        revoke();
        return;
      }
      const result = await response.json();
      if (!response.ok) {
        if (response.status < 500) confirmed = true;
        throw Error(result.error || "操作未完成");
      }
      const canonical = await load();
      const baseline = primaryBaseline(info.data, canonical);
      dateField.setValue(canonical.nextFollowUp, true);
      updatedField.setValue(baseline.updatedAt as string, true);
      historyField.setValue(canonical.legacyFollowUps, true);
      info.setData(baseline);
      if (typeof baseline.updatedAt === "string")
        info.setLastUpdateTime(Date.parse(baseline.updatedAt));
      setSnapshot(canonical);
      setDue(canonical.nextFollowUp ? beijingInput(canonical.nextFollowUp) : "");
      setReason("");
      confirmed = true;
      setMessage(
        primaryImportMessage(result, Number(info.id)) ??
          `已核实保存；实际变更 ${result.changedCount ?? result.imported ?? 0} 项。`,
      );
    } catch (e) {
      setMessage(
        `${e instanceof Error ? e.message : "操作未完成"}${confirmed ? "。输入已保留，请刷新核对版本后重试。" : "。结果待核实，请用原操作重试。"}`,
      );
    } finally {
      if (confirmed || !pending.current) {
        pending.current = null;
        sessionStorage.removeItem(storageKey);
        setUnknown(false);
        setProcessing(false);
      } else setUnknown(true);
      running.current = false;
      setBusy(false);
    }
  }
  const task = snapshot?.currentTask;
  const locked = !!readOnly || busy || processing || unknown || !snapshot || snapshot.closed;
  const executable =
    !!snapshot &&
    snapshot.ownerID === snapshot.userID &&
    task?.assigneeID === snapshot.userID &&
    !task?.needsAssignment;
  return (
    <section className="field-type" aria-label="主跟进事项控制">
      <h3>下次主跟进</h3>
      <p>时间为北京时间；操作单独保存，其他未保存字段继续保留。普通追加记录不表示事项完成。</p>
      {!info.id && <p>请先保存咨询。</p>}
      {snapshot && (
        <p>
          {snapshot.state === "blocked"
            ? "旧来源待管理员处理，暂不能切换"
            : task
              ? `主事项 #${task.id}${task.needsReview ? " · 待核对" : ""}${task.needsAssignment ? " · 待分派" : ""}`
              : "未安排主跟进"}
        </p>
      )}
      {snapshot && !locked && (
        <p>
          <a
            href={`/crm-center/followups?kind=inquiry&id=${info.id}`}
            target="_blank"
            rel="noopener noreferrer"
          >
            在新标签打开全部跟进事项
          </a>
        </p>
      )}
      <fieldset disabled={locked}>
        <label>
          北京时间
          <input type="datetime-local" value={due} onChange={(e) => setDue(e.target.value)} />
        </label>
        <label>
          改期或取消原因（至少10字）
          <textarea value={reason} maxLength={2000} onChange={(e) => setReason(e.target.value)} />
        </label>
        {snapshot?.state === "unmapped" && snapshot.nextFollowUp && snapshot.canImport && (
          <button type="button" onClick={() => void submit("importLegacyFollowups")}>
            核对旧日期并导入待核对事项
          </button>
        )}
        {snapshot && canArrangePrimary(snapshot) && (
          <button
            type="button"
            disabled={!due || (!snapshot?.ownerID && !snapshot?.canArrangeUnassigned)}
            onClick={() => void submit("schedulePrimaryFollowup")}
          >
            安排主跟进
          </button>
        )}
        {task && executable && (
          <>
            {task.needsReview ? (
              <button type="button" onClick={() => void submit("confirmLegacyFollowup")}>
                确认主事项与当前责任
              </button>
            ) : (
              <button
                type="button"
                disabled={!due || reason.trim().length < 10}
                onClick={() => void submit("postponeFollowup")}
              >
                保存改期
              </button>
            )}
            <button
              type="button"
              disabled={reason.trim().length < 10}
              onClick={() => void submit("cancelFollowup")}
            >
              取消主事项
            </button>
          </>
        )}
      </fieldset>
      {unknown && (
        <button
          type="button"
          disabled={busy || !pending.current}
          onClick={() => void submit("", true)}
        >
          原操作重试并核实结果
        </button>
      )}
      {!unknown && (
        <button
          type="button"
          disabled={busy || processing}
          onClick={() =>
            void load()
              .then(setSnapshot)
              .catch((e) => setMessage(e.message))
          }
        >
          刷新主事项版本（保留输入）
        </button>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
};
