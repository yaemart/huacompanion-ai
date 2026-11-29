"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import type { FollowupContext, FollowupItem, FollowupPage } from "../../lib/crm-followups";
import { followupPayload } from "../../lib/crm-followup-ui";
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
}: {
  edit: FollowupEdit;
  locked: boolean;
  onSubmit: (payload: Record<string, unknown>) => void;
  onCancel: () => void;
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
          edit.page.items.find((t) => t.id === Number(values.existingID)),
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
        <fieldset disabled={locked}>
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
            <label>
              已有待办（当前页）
              <select
                required
                value={values.existingID}
                onChange={(e) => set("existingID", e.target.value)}
              >
                <option value="">请选择</option>
                {edit.page.items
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
                仅列出当前页同一原业务；可取消表单翻页核对后再操作。引用附加事项不会把它改成主事项。
              </small>
            </label>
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
