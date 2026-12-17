import type { ReactNode } from "react";
import { useState } from "react";
import type { useDelivery } from "./useDelivery";
import styles from "./delivery.module.css";
const notices = {
  denied: ["Access has changed. Refresh your account.", "权限或身份已变化，请刷新账号。"],
  conflict: ["Updated. Review the new details and choose again.", "状态已变更，请重新核对并选择。"],
  saved: ["Recorded. Current details are shown below.", "已记录，下方为当前进度。"],
  storage: [
    "Cannot safely retain this request. Check this tab’s storage before continuing.",
    "无法安全保留请求，请核对当前标签页存储后再操作。",
  ],
  invalid: ["Check the submitted details and choose again.", "请重新核对提交内容。"],
  pending: ["The result is unknown.", "结果待核实。"],
  unavailable: [
    "No verified delivery details yet. Please check again later.",
    "暂未查到可核实的交付安排，请稍后重试。",
  ],
};
export function DeliveryPanel({
  control: c,
  children,
  zh,
}: {
  control: ReturnType<typeof useDelivery>;
  children: ReactNode;
  zh: boolean;
}) {
  const t = (en: string, cn: string) => (zh ? cn : en);
  return (
    <section className={styles.panel} data-delivery="" lang={zh ? "zh" : "en"} dir="ltr">
      <button type="button" data-open="" disabled={c.busy} onClick={() => void c.open()}>
        {c.busy
          ? t("Checking…", "核对中…")
          : c.view
            ? t("Refresh delivery", "刷新分项交付")
            : t("Delivery details", "分项交付")}
      </button>
      {c.notice && (
        <p role="status" data-conflict={c.notice === "conflict" ? "" : undefined}>
          {notices[c.notice][zh ? 1 : 0]}
        </p>
      )}
      {c.pending && !c.busy && (
        <div role="alert">
          <p>
            {t(
              "An earlier request is unresolved. Retry the exact request to check its receipt.",
              "有未核实的提交，请用原内容和原键核对回执。",
            )}
          </p>
          <button type="button" data-retry="" onClick={() => void c.submit()}>
            {t("Retry original request", "原键重试")}
          </button>
        </div>
      )}
      {c.view && (
        <div data-loaded={c.view.caseID}>
          <fieldset disabled={c.busy || !!c.pending || !!c.choice}>{children}</fieldset>
        </div>
      )}
      {c.choice && <Decision control={c} zh={zh} />}
    </section>
  );
}
function Decision({ control: c, zh }: { control: ReturnType<typeof useDelivery>; zh: boolean }) {
  const [reason, setReason] = useState(""),
    [explicit, setExplicit] = useState(false);
  const choice = c.choice!;
  return (
    <fieldset className={styles.confirm}>
      <legend>{choice.label}</legend>
      {choice.reason && (
        <label>
          {zh ? "原因" : "Reason"}
          <textarea
            autoFocus
            maxLength={1000}
            value={reason}
            onChange={(e) => {
              setReason(e.target.value);
              setExplicit(false);
            }}
          />
        </label>
      )}
      <label>
        <input
          autoFocus={!choice.reason}
          data-consent=""
          type="checkbox"
          checked={explicit}
          onChange={(e) => setExplicit(e.target.checked)}
        />
        {zh
          ? "我已核对以上内容，同意此操作"
          : "I have checked the details and agree to this action."}
      </label>
      <button
        type="button"
        data-submit=""
        disabled={!explicit || (choice.reason && !reason.trim()) || c.busy}
        onClick={() => void c.submit(reason)}
      >
        {zh ? "确认提交" : "Submit decision"}
      </button>
      <button type="button" onClick={c.cancel}>
        {zh ? "返回核对" : "Go back"}
      </button>
    </fieldset>
  );
}
export function Schedule({
  value,
  zh,
}: {
  value: {
    location: string;
    customerConditions: string;
    executor: string;
    startsAt: string;
    endsAt: string;
  } | null;
  zh: boolean;
}) {
  if (!value) return null;
  return (
    <p>
      {zh ? "已确认安排" : "Confirmed appointment"} · {value.executor} · {value.location}
      <br />
      {value.startsAt} – {value.endsAt}
      <br />
      {value.customerConditions}
    </p>
  );
}
export function statusText(status: string, zh: boolean) {
  const labels: Record<string, [string, string]> = {
    pending: ["Pending", "待安排"],
    reserved: ["Reserved", "已预留"],
    ready: ["Ready", "可开工"],
    "in-progress": ["In progress", "执行中"],
    paused: ["Paused", "已暂停"],
    delivered: ["Awaiting acceptance", "待验收"],
    accepted: ["Accepted", "已验收"],
    cancelled: ["Cancelled", "已取消"],
    disputed: ["In dispute", "争议中"],
    sent: ["Awaiting your review", "待核对"],
    confirmed: ["Confirmed", "已签认"],
    withdrawn: ["Withdrawn", "已撤回"],
    declined: ["Declined", "已拒绝"],
  };
  return labels[status]?.[zh ? 1 : 0] ?? status;
}

export function Stage({ stage, zh }: { stage: string; zh: boolean }) {
  const labels: Record<string, [string, string]> = {
    accepted: ["Awaiting arrangements", "待安排"],
    scheduled: ["Scheduled", "已安排"],
    "in-service": ["In service", "服务中"],
    completed: ["Completed", "已完成"],
    cancelled: ["Cancelled", "已取消"],
  };
  return (
    <p data-stage={stage}>
      {zh ? "整单进度" : "Overall progress"} ·{" "}
      {labels[stage]?.[zh ? 1 : 0] ?? statusText(stage, zh)}
    </p>
  );
}
