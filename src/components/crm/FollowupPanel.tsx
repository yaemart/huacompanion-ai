"use client";
import { useState, useRef, useEffect } from "react";
import type { FollowupItem, FollowupPage } from "../../lib/crm-followups";
import { followUpLabel } from "../../lib/crm-overview-view";
import { followupHref, followupOutcome } from "../../lib/crm-followup-ui";
import { FollowupAssignments } from "./FollowupAssignments";
import { toggleFollowupSelection, type FollowupSelection } from "../../lib/crm-followup-selection";
import { readIfCurrent } from "../../lib/crm-current-read";
import { Pager } from "./Pager";
import { read } from "./api";
import type { FollowupEdit } from "./FollowupForm";
export function FollowupPanel({
  data,
  disabled,
  onEdit,
  onPage,
  onError,
  selection,
  onSelection,
  onSubmit,
}: {
  selection?: FollowupSelection;
  onSelection?: (selection: FollowupSelection | undefined) => void;
  onSubmit?: (input: Record<string, unknown>) => void;
  data: FollowupPage;
  disabled: boolean;
  onEdit: (edit: FollowupEdit) => void;
  onPage: (page: number) => void;
  onError: (error: unknown) => void;
}) {
  const [events, setEvents] = useState<{
    taskID: number;
    items: {
      id: number;
      actorID?: number;
      action: string;
      at: string;
      details: Record<string, unknown>;
    }[];
    total: number;
    page: number;
    limit: number;
  }>();
  const [loading, setLoading] = useState(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => {
      active.current = false;
    };
  }, []);
  function edit(action: string, title: string, task?: FollowupItem, management = false) {
    onEdit({ action, title, task, context: data.context, management, page: data });
  }
  async function history(taskID: number, page = 1) {
    setEvents(undefined);
    setLoading(true);
    await readIfCurrent(
      () =>
        read<Omit<NonNullable<typeof events>, "taskID">>("followupEvents", {
          kind: data.context.kind,
          id: data.context.id,
          taskID,
          page,
        }),
      () => active.current,
      (r) => setEvents({ ...r, taskID }),
      onError,
    );
    if (active.current) setLoading(false);
  }

  return (
    <section aria-label="跟进事项">
      <h3>跟进事项</h3>
      <p>{followupOutcome(data.summary, data.primaryState)}</p>
      <p>
        最早可执行跟进：{followUpLabel(data.summary.nextDueAt)} · 其余可执行{" "}
        {data.summary.remaining} · 待核对 {data.summary.needsReview} · 待分派{" "}
        {data.summary.needsAssignment} · 挂起 {data.summary.suspended}
      </p>
      <p>
        读取时间：{followUpLabel(data.asOf)}。截止时间均为北京时间；状态标记可能重叠，请勿相加。
      </p>
      <p>附加事项不会自动成为下一主跟进；请在原咨询核对是否已安排下一主事项。</p>
      {data.canCreate && (
        <button disabled={disabled} onClick={() => edit("createFollowup", "新建附加事项")}>
          新建附加事项
        </button>
      )}
      {data.context.kind === "inquiry" && (
        <p>
          <a href={`/admin/collections/inquiries/${data.context.id}`}>
            到原咨询核对或首次安排主跟进
          </a>
        </p>
      )}
      {!data.items.length && <p>当前权限范围内暂无跟进事项。</p>}
      {data.canManage && onSelection && onSubmit && (
        <FollowupAssignments
          selection={selection}
          disabled={disabled}
          onClear={() => onSelection(undefined)}
          onSubmit={onSubmit}
          onError={onError}
        />
      )}
      <ul className="crm-cards">
        {data.items.map((task) => (
          <li key={task.id}>
            <h4>{task.title}</h4>
            {task.canAssign && onSelection && (
              <label className="crm-check">
                <input
                  type="checkbox"
                  disabled={disabled}
                  checked={Boolean(selection?.items.some((t) => t.id === task.id))}
                  onChange={() => {
                    try {
                      onSelection(toggleFollowupSelection(selection, data, task));
                    } catch (e) {
                      onError(e);
                    }
                  }}
                />
                选择 {task.reference} 进行分派
              </label>
            )}
            <p>
              {task.reference} · {task.type === "primary" ? "主事项" : "附加事项"} ·{" "}
              {task.state === "pending" ? "待办" : task.state === "completed" ? "已完成" : "已取消"}
            </p>
            <p>{task.description || "未填写说明"}</p>
            <p>
              截止：{followUpLabel(task.dueAt)} · 执行人编号：{task.assigneeID ?? "待分派"}
            </p>
            {task.suspended && <p className="crm-warning">业务关闭或归档，事项挂起</p>}
            {task.needsReview && <p className="crm-warning">待核对，确认前不可执行</p>}
            {task.state === "pending" && task.needsAssignment && (
              <p className="crm-warning">待分派，与当前原业务负责人不一致</p>
            )}
            {task.overdue && <p>已逾期</p>}
            {task.dueToday && <p>今日到期</p>}
            {data.context.kind === "client" && task.anchorKind === "inquiry" && (
              <a href={followupHref("inquiry", task.anchorID)}>打开原咨询事项</a>
            )}
            <div className="crm-toolbar">
              {task.canExecute && task.needsReview && (
                <button
                  disabled={disabled}
                  onClick={() => edit("confirmFollowupReview", "确认核对", task)}
                >
                  确认核对
                </button>
              )}
              {task.canExecute && !task.needsReview && (
                <>
                  <button
                    disabled={disabled}
                    onClick={() => edit("completeFollowup", "完成并选择下一步", task)}
                  >
                    完成
                  </button>
                  <button
                    disabled={disabled}
                    onClick={() => edit("postponeFollowup", "改期", task)}
                  >
                    改期
                  </button>
                  <button
                    disabled={disabled}
                    onClick={() => edit("appendFollowupNote", "追加记录", task)}
                  >
                    追加记录
                  </button>
                  <button
                    disabled={disabled}
                    onClick={() => edit("cancelFollowup", "取消事项", task)}
                  >
                    取消事项
                  </button>
                </>
              )}
              {task.canManage && task.state === "pending" && (
                <>
                  <button
                    disabled={disabled}
                    onClick={() => edit("appendFollowupNote", "管理备注", task, true)}
                  >
                    管理备注
                  </button>
                  <button
                    disabled={disabled}
                    onClick={() => edit("cancelFollowup", "管理取消", task, true)}
                  >
                    管理取消
                  </button>
                </>
              )}
              {task.canCorrect && (
                <button
                  disabled={disabled}
                  onClick={() => edit("correctFollowup", "追加更正", task, task.canManage)}
                >
                  追加更正
                </button>
              )}
              <button disabled={disabled || loading} onClick={() => void history(task.id)}>
                查看记录
              </button>
            </div>
          </li>
        ))}
      </ul>
      <Pager label="跟进事项" data={data} disabled={disabled} onPage={onPage} />
      {loading && <p role="status">正在读取事项记录…</p>}
      {events && (
        <section aria-label="事项记录">
          <h4>事项 #{events.taskID} 的只读记录</h4>
          <ul>
            {events.items.map((e) => (
              <li key={e.id}>
                {followUpLabel(e.at)} ·{" "}
                {(
                  {
                    created: "新建",
                    completeFollowup: "完成",
                    postponeFollowup: "改期",
                    cancelFollowup: "取消",
                    appendFollowupNote: "追加记录",
                    correctFollowup: "追加更正",
                    confirmFollowupReview: "确认核对",
                    confirmLegacyFollowup: "确认旧记录核对",
                    "management-note": "管理备注",
                    "management-canceled": "管理取消",
                    "management-correction": "管理更正",
                    postponed: "改期",
                    canceled: "取消",
                    assigned: "分派",
                    noted: "追加记录",
                    corrected: "追加更正",
                    reviewed: "核对",
                    "legacy-imported": "旧记录导入",
                  } as Record<string, string>
                )[e.action] ?? "事项记录"}{" "}
                · 操作者编号 {e.actorID ?? "未知"}
                {["body", "reason", "endReason"].map((key) =>
                  typeof e.details[key] === "string" ? (
                    <p key={key}>
                      {key === "body" ? "内容" : "原因"}：{String(e.details[key])}
                    </p>
                  ) : null,
                )}
                {e.details.source === "legacy-import" && (
                  <p>旧记录导入；原操作者与安排时间未知。</p>
                )}
                {typeof e.details.continuationTaskID === "number" && (
                  <p>后续事项编号：{e.details.continuationTaskID}</p>
                )}
              </li>
            ))}
          </ul>
          <Pager
            label="事项记录"
            data={events}
            disabled={disabled || loading}
            onPage={(page) => void history(events.taskID, page)}
          />
        </section>
      )}
    </section>
  );
}
