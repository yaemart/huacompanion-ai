"use client";
import { useState } from "react";
import type { FollowupQueue } from "../../lib/crm-followup-queue";
import { followupHref } from "../../lib/crm-followup-ui";
import { read } from "./api";
import { Pager } from "./Pager";
export function FollowupAssignmentQueue({
  disabled,
  onError,
}: {
  disabled: boolean;
  onError: (e: unknown) => void;
}) {
  const [data, setData] = useState<FollowupQueue>(),
    [busy, setBusy] = useState(false);
  async function load(page = 1) {
    setData(undefined);
    setBusy(true);
    try {
      setData(await read<FollowupQueue>("followupAssignmentQueue", { page }));
    } catch (e) {
      onError(e);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="crm-panel" aria-label="事项待分派队列">
      <h3>事项待分派（主管）</h3>
      <p>
        只按当前原业务权限列出执行人不匹配的待办；包含尚未关联客户的原咨询，不推断客户归属。原业务未有有效负责人时，先完成责任分派。
      </p>
      <button disabled={disabled || busy} onClick={() => void load()}>
        读取事项待分派
      </button>
      {!data ? (
        <p>{busy ? "正在读取…" : "尚未读取队列，读取失败不代表没有待办。"}</p>
      ) : (
        <>
          <p>当前范围内共 {data.total} 个原业务</p>
          <ul>
            {data.items.map((i) => (
              <li key={`${i.kind}:${i.id}`}>
                {i.kind === "client" ? "客户" : "原咨询"} {i.reference} · 待分派 {i.pendingCount} 项
                ·{" "}
                {i.effectiveAssigneeID
                  ? `当前负责人编号 ${i.effectiveAssigneeID}`
                  : "原业务负责人待核对"}{" "}
                ·{" "}
                <a
                  aria-disabled={disabled}
                  href={disabled ? undefined : followupHref(i.kind, i.id)}
                >
                  打开原业务逐项核对
                </a>
              </li>
            ))}
          </ul>
          {!data.items.length && <p>当前范围内暂无待分派事项。</p>}
          <Pager
            label="事项待分派原业务"
            data={data}
            disabled={disabled || busy}
            onPage={(page) => void load(page)}
          />
        </>
      )}
    </section>
  );
}
