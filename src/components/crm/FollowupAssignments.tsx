"use client";
import {
  captureFollowupAssignment,
  type FollowupSelection,
} from "../../lib/crm-followup-selection";
export function FollowupAssignments({
  selection,
  disabled,
  onClear,
  onSubmit,
  onError,
}: {
  selection?: FollowupSelection;
  disabled: boolean;
  onClear: () => void;
  onSubmit: (input: Record<string, unknown>) => void;
  onError: (e: unknown) => void;
}) {
  const count = selection?.items.length ?? 0;
  return (
    <section aria-label="显式分派跟进事项" className="crm-review">
      <h4>事项执行人分派</h4>
      <p>
        已选择 {count} / 20
        项。默认不勾选；只分派给当前原业务负责人，不代为完成。翻页保留原版本，不同业务负责人分别操作。
      </p>
      {count > 0 && (
        <>
          <ul>
            {selection!.items.map((t) => (
              <li key={t.id}>
                {t.reference} · 原执行人 {t.assigneeID ?? "未分派"} → {t.effectiveAssigneeID} ·
                原版本 {t.revision}
              </li>
            ))}
          </ul>
          <button
            disabled={disabled}
            onClick={() => {
              try {
                onSubmit(captureFollowupAssignment(selection!));
              } catch (e) {
                onError(e);
              }
            }}
          >
            确认分派所选事项
          </button>
          <button disabled={disabled} onClick={onClear}>
            取消全部选择
          </button>
        </>
      )}
      <p>客户责任转交与事项分派是两次独立操作。分派失败不撤销已确认的责任转交；以各自回执为准。</p>
    </section>
  );
}
