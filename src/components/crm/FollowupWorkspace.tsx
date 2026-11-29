"use client";
import { useEffect, useRef, useState } from "react";
import type { FollowupPage, FollowupReadContext } from "../../lib/crm-followups";
import { beginCrmWrite, settleCrmWrite, type CrmWriteState } from "../../lib/crm-client";
import { confirmedFollowup } from "../../lib/crm-followup-ui";
import { useUnsavedDraft } from "../admin/useDraftProtection";
import { read, ReadError } from "./api";
import type { FollowupSelection } from "../../lib/crm-followup-selection";
import { crmJournalOrigin, restoreCrmJournal } from "../../lib/crm-write-journal";
import { FollowupPanel } from "./FollowupPanel";
import { FollowupForm, type FollowupEdit } from "./FollowupForm";
import "./crm.css";
export function FollowupWorkspace({
  context,
  viewerID,
}: {
  context: FollowupReadContext;
  viewerID: number;
}) {
  const [selection, setSelection] = useState<FollowupSelection>();
  const [data, setData] = useState<FollowupPage>(),
    [edit, setEdit] = useState<FollowupEdit>(),
    [pending, setPending] = useState<CrmWriteState>(),
    [busy, setBusy] = useState(false),
    [denied, setDenied] = useState(false),
    [message, setMessage] = useState("");
  const write = useRef<CrmWriteState>(undefined),
    sending = useRef(false),
    sequence = useRef(0);
  const { confirmDiscard, navigateAfterSave } = useUnsavedDraft(
    Boolean(edit || pending || selection?.items.length),
  );
  const [recoveryPath, setRecoveryPath] = useState("");
  const key = `hua-crm-write:${viewerID}`;
  function failed(e: unknown) {
    setMessage(e instanceof Error ? e.message : "读取失败，请重试");
    if (e instanceof ReadError) setData(undefined);
    if (e instanceof ReadError && [401, 403, 404].includes(e.status)) {
      sequence.current++;
      setEdit(undefined);
      setSelection(undefined);
      setDenied(true);
    }
  }
  async function load(page = 1) {
    const seq = ++sequence.current;
    setData(undefined);
    try {
      const d = await read<FollowupPage>("followupList", { ...context, page });
      if (seq === sequence.current) setData(d);
    } catch (e) {
      if (seq === sequence.current) failed(e);
    }
  }
  useEffect(() => {
    void load();
    try {
      const saved = sessionStorage.getItem(key);
      if (saved) {
        const restored = restoreCrmJournal(saved);
        if (restored.origin !== crmJournalOrigin(window.location.pathname + window.location.search))
          setRecoveryPath(restored.origin);
        write.current = restored.operation;
        setPending(restored.operation);
        setMessage("已恢复原操作，只能重试原请求以核对回执。");
      }
    } catch {
      setDenied(true);
      setMessage("原操作记录不可读取，请先核对操作历史。");
    }
    return () => {
      sequence.current++;
    };
  }, []);
  async function submit(input?: Record<string, unknown>) {
    if (sending.current || (!input && !write.current)) return;
    const op = write.current ?? beginCrmWrite(input!, crypto.randomUUID());
    try {
      sessionStorage.setItem(
        key,
        JSON.stringify({
          ...op,
          origin: crmJournalOrigin(window.location.pathname + window.location.search),
        }),
      );
    } catch {
      setMessage("无法保存原操作，请启用会话存储后重试。");
      return;
    }
    write.current = op;
    setPending(op);
    sending.current = true;
    setBusy(true);
    let status: number | undefined;
    try {
      const r = await fetch("/api/crm", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CRM-Actor-ID": String(viewerID) },
        body: op.payload,
      });
      status = r.status;
      const v = await r.json().catch(() => null),
        original = JSON.parse(op.payload);
      const confirmed = r.ok && confirmedFollowup(v, original);
      const next = settleCrmWrite(op, status, confirmed);
      write.current = next;
      setPending(next);
      if (next)
        sessionStorage.setItem(
          key,
          JSON.stringify({
            ...next,
            origin: crmJournalOrigin(window.location.pathname + window.location.search),
          }),
        );
      else sessionStorage.removeItem(key);
      if (confirmed) {
        setEdit(undefined);
        setSelection(undefined);
        setMessage(`操作已确认，实际变更 ${v.changedCount} 项。以下为重读的当前资料。`);
        await load();
      } else if ([401, 403, 404].includes(status))
        failed(new ReadError(status, "登录、权限或业务范围已变化，已隐藏原资料。请重新核对。"));
      else
        setMessage(
          `${v?.error || "未收到有效回执"}。${next ? "结果未知，只能重试原操作。" : "填写已保留，请复制填写、取消并重新打开核对版本。"}`,
        );
    } catch {
      const next = settleCrmWrite(op, status, false);
      write.current = next;
      setPending(next);
      if (next)
        sessionStorage.setItem(
          key,
          JSON.stringify({
            ...next,
            origin: crmJournalOrigin(window.location.pathname + window.location.search),
          }),
        );
      setMessage("结果未知，原键和正文已保留，只能重试原操作。");
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }
  const locked = busy || Boolean(pending);
  return (
    <main className="crm-center">
      <h1>{context.kind === "inquiry" ? "原咨询" : "客户"}跟进事项</h1>
      <p>独立按原业务权限读取。内部操作不改变旧客户对外授权。</p>
      <a href="/crm-center">返回客户总览</a>
      <p role="status" aria-live="polite">
        {message}
      </p>
      {denied ? (
        <a href="/admin/login">重新登录核对员工权限</a>
      ) : (
        <>
          <button disabled={locked || Boolean(edit)} onClick={() => void load()}>
            重新读取事项
          </button>
          {data ? (
            <FollowupPanel
              selection={selection}
              onSelection={setSelection}
              onSubmit={(p) => void submit(p)}
              key={data.asOf}
              data={data}
              disabled={locked || Boolean(edit)}
              onEdit={(edit) => {
                if (!selection?.items.length || confirmDiscard()) {
                  setSelection(undefined);
                  setEdit(edit);
                }
              }}
              onPage={(page) => void load(page)}
              onError={failed}
            />
          ) : (
            <p>尚未读取到事项。读取失败不代表没有待办。</p>
          )}
          {edit && (
            <FollowupForm
              key={`${edit.action}:${edit.task?.id}`}
              onError={failed}
              edit={edit}
              locked={locked}
              onSubmit={(p) => void submit(p)}
              onCancel={() => {
                if (!locked && confirmDiscard()) setEdit(undefined);
                setSelection(undefined);
              }}
            />
          )}
        </>
      )}
      {pending && !denied && (
        <section className="crm-panel" aria-label="原操作核实">
          <p>原操作尚未确认，其他写入暂停。</p>
          <button disabled={busy || Boolean(recoveryPath)} onClick={() => void submit()}>
            重试原操作
          </button>
          {recoveryPath && <a href={recoveryPath}>返回原操作页面核对</a>}
          {!recoveryPath && pending.unknown && (
            <button disabled={busy} onClick={() => navigateAfterSave(window.location.href)}>
              保留原操作并刷新核对
            </button>
          )}
        </section>
      )}
    </main>
  );
}
