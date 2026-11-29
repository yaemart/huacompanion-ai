"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { FollowupContext, FollowupItem, FollowupPage } from "../../lib/crm-followups";
import { followupPayload, mergeContinuationPage } from "../../lib/crm-followup-ui";
import { read, ReadError } from "./api";
import { readIfCurrent } from "../../lib/crm-current-read";
import { Pager } from "./Pager";
import { beijingInput } from "../../lib/crm-primary-control";
export interface FollowupEdit {
  action: string;
  title: string;
  context: FollowupContext;
  task?: FollowupItem;
  management?: boolean;
  page: FollowupPage;
}
export function FollowupForm({
  edit,
  locked,
  onSubmit,
  onCancel,
  onError,
}: {
  edit: FollowupEdit;
  locked: boolean;
  onSubmit: (payload: Record<string, unknown>) => void;
  onCancel: () => void;
  onError?: (error: unknown) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>({
    title: "",
    description: "",
    due: edit.task ? beijingInput(edit.task.dueAt) : "",
    body: "",
    reason: "",
    continuation: "",
    existingID: "",
    assigneeID: String(edit.task?.effectiveAssigneeID ?? edit.page.createAssigneeID ?? ""),
    management: String(Boolean(edit.management)),
  });
  const [error, setError] = useState("");
  const [candidates, setCandidates] = useState(edit.page.items),
    [candidatePage, setCandidatePage] = useState(edit.page),
    [candidateLoading, setCandidateLoading] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  async function loadCandidates(page: number) {
    setCandidateLoading(true);
    await readIfCurrent(
      () =>
        read<FollowupPage>("followupList", {
          kind: edit.context.kind,
          id: edit.context.id,
          page,
          limit: 20,
        }),
      () => active.current,
      (result) => {
        if (result.viewerID !== edit.page.viewerID) {
          onError?.(new ReadError(403, "员工身份已变化，请重新登录核对"));
          return;
        }
        setCandidates((old) => mergeContinuationPage(old, result.items, Number(values.existingID)));
        setCandidatePage(result);
      },
      (error) => {
        setError(error instanceof Error ? error.message : "读取候选失败");
        onError?.(error);
      },
    );
    if (active.current) setCandidateLoading(false);
  }

  const ref = useRef<HTMLElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView({ block: "start" });
    ref.current?.querySelector<HTMLElement>("input,textarea,select,button")?.focus();
  }, []);
  const set = (key: string, value: string) => setValues((v) => ({ ...v, [key]: value }));
  const complete = edit.action === "completeFollowup",
    create = edit.action === "createFollowup" || (complete && values.continuation === "create");
  const body = ["completeFollowup", "appendFollowupNote", "correctFollowup"].includes(edit.action);
  const reason =
    ["postponeFollowup", "cancelFollowup", "correctFollowup"].includes(edit.action) ||
    (complete && values.continuation === "end");
  function submit(e: FormEvent) {
    e.preventDefault();
    try {
      onSubmit(
        followupPayload(
          edit.context,
          edit.task,
          edit.action,
          values,
          candidates.find((t) => t.id === Number(values.existingID)),
        ),
      );
      setError("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "请核对输入");
    }
  }
  return (
    <section ref={ref} className="crm-panel" aria-label={edit.title}>
      <h3>{edit.title}</h3>
      <p>
        提交使用打开时的版本。冲突后保留填写，请复制填写、取消并重新打开核对；结果未知时只能重试原操作。
      </p>
      {edit.task && (
        <p>
          {edit.task.reference} · {edit.task.title} · 第 {edit.task.revision} 版（原标题和说明只读）
        </p>
      )}
      {edit.management && (
        <p className="crm-warning">管理动作，明确记录管理身份；不能代他人完成或改期。</p>
      )}
      <p role="alert">{error}</p>
      <form onSubmit={submit}>
        <fieldset disabled={locked || candidateLoading}>
          {body && (
            <label>
              {complete ? "本次结果" : "追加内容"}
              <textarea
                required
                maxLength={2000}
                value={values.body}
                onChange={(e) => set("body", e.target.value)}
              />
            </label>
          )}
          {complete && (
            <label>
              完成后的下一步
              <select
                required
                value={values.continuation}
                onChange={(e) => set("continuation", e.target.value)}
              >
                <option value="">请选择，不默认结束</option>
                <option value="create">新建下一步</option>
                <option value="existing">引用同一业务已有待办</option>
                <option value="end">结束并说明原因</option>
              </select>
            </label>
          )}
          {complete && values.continuation === "existing" && (
            <div>
              <label>
                已有待办（已读取候选）
                <select
                  required
                  value={values.existingID}
                  onChange={(e) => set("existingID", e.target.value)}
                >
                  <option value="">请选择</option>
                  {candidates
                    .filter(
                      (t) =>
                        t.id !== edit.task?.id &&
                        t.state === "pending" &&
                        !t.needsReview &&
                        !t.needsAssignment &&
                        !t.suspended &&
                        t.anchorKind === edit.task?.anchorKind &&
                        t.anchorID === edit.task.anchorID,
                    )
                    .map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.reference} · {t.title}
                      </option>
                    ))}
                </select>
                <small>
                  原事项保持打开，可独立翻页读取同一原业务候选；已选候选保留原版本。引用附加事项不会把它改成主事项。
                </small>
              </label>
              <Pager
                label="续办候选"
                data={candidatePage}
                disabled={locked || candidateLoading}
                onPage={(page) => void loadCandidates(page)}
              />
              {candidateLoading && <p role="status">正在读取续办候选…</p>}
            </div>
          )}
          {create && (
            <>
              <label>
                下一步标题
                <input
                  required
                  maxLength={200}
                  value={values.title}
                  onChange={(e) => set("title", e.target.value)}
                />
              </label>
              <label>
                说明
                <textarea
                  maxLength={2000}
                  value={values.description}
                  onChange={(e) => set("description", e.target.value)}
                />
              </label>
              <p>执行人使用当前原业务负责人；未分派时由主管后续显式分派。</p>
            </>
          )}
          {(create || edit.action === "postponeFollowup") && (
            <label>
              截止时间（北京时间 UTC+8）
              <input
                required
                type="datetime-local"
                value={values.due}
                onChange={(e) => set("due", e.target.value)}
              />
            </label>
          )}
          {reason && (
            <label>
              原因{edit.action === "postponeFollowup" ? "（至少10字）" : ""}
              <textarea
                required
                minLength={edit.action === "postponeFollowup" ? 10 : 1}
                maxLength={2000}
                value={values.reason}
                onChange={(e) => set("reason", e.target.value)}
              />
            </label>
          )}
          <button>确认{edit.title}</button>
          <button type="button" onClick={onCancel}>
            取消填写
          </button>
        </fieldset>
      </form>
    </section>
  );
}
