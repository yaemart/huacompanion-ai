import { useEffect, useRef, useState } from "react";
import type { StaffFrozenContracts } from "../../server/business/quote-v3-staff-read";
import { randomClientID } from "../../lib/client-id";
import { OwnerFunds } from "./OwnerFunds";
import { GrantDesk } from "./GrantDesk";
import { Supplement } from "./Supplement";
import { TermApproval } from "./TermApproval";
export type Submit = (intent: Record<string, unknown>) => Promise<void>;
const api = "/api/business/finance";
export function StaffFunds({
  data,
  reload,
  locked,
}: {
  data: StaffFrozenContracts;
  reload: (message: string) => void;
  locked: boolean;
}) {
  const key = ["hua.finance.pending", data.actorID, data.teamID, data.caseID].join(".");
  const [pending, setPending] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const active = useRef(false);
  const sending = useRef(false);
  useEffect(() => {
    active.current = true;
    try {
      setPending(sessionStorage.getItem(key));
    } catch {
      setMessage("当前浏览器不能保留回执查询键，无法提交。");
    }
    return () => {
      active.current = false;
    };
  }, [key]);
  const finance = data.finance;
  if (!finance) return null;
  const r = finance.review;
  const labels = new Map(
    data.quotes.flatMap((q) => q.lines.map((l) => [l.lineId, l.label] as const)),
  );
  async function execute(command?: Record<string, unknown>) {
    if (!active.current || locked || document.hidden || !document.hasFocus() || sending.current)
      return;
    sending.current = true;
    setBusy(true);
    setMessage("");
    try {
      const previous = sessionStorage.getItem(key);
      if (previous && command) {
        setPending(previous);
        return;
      }
      // A response can settle in the previous mount while this desk is revalidating.
      if (!command && !previous) {
        setPending(null);
        reload("原操作的待核状态已变化，请按最新记录核对结果。");
        return;
      }
      const operationKey = previous ?? randomClientID();
      sessionStorage.setItem(key, operationKey);
      setPending(operationKey);
      const response = await fetch(
        command ? api : api + "/receipt?operationKey=" + encodeURIComponent(operationKey),
        {
          method: command ? "POST" : "GET",
          cache: "no-store",
          redirect: "error",
          ...(command && {
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              ...command,
              protocol: "finance-v1",
              expectedActorID: data.actorID,
              operationKey,
              ...(!["bind-person", "grant-staff", "revoke-staff"].includes(
                String(command.action),
              ) && { caseID: data.caseID, expectedCaseRevision: data.caseRevision }),
            }),
          }),
        },
      );
      const result = await response.json();
      const success =
        response.ok &&
        result.operationKey === operationKey &&
        (!command || result.action === command.action);
      const rejected =
        command &&
        [400, 401, 403, 404, 409, 413, 503].includes(response.status) &&
        result.outcome !== "commit-unknown";
      if ((success || rejected) && sessionStorage.getItem(key) === operationKey)
        sessionStorage.removeItem(key);
      if (!active.current) return;
      if (success) {
        reload("已核实操作回执，已重新读取当前条款与授权。");
        return;
      }
      if (rejected) {
        setPending(null);
        if ([401, 403, 404, 409].includes(response.status)) {
          reload("本次未写入。请按最新身份、授权和版本重新办理。");
          return;
        }
        setMessage(
          response.status === 503
            ? "当前无法核验资金记录，稍后再试。"
            : "请核对填写内容及条款版本。",
        );
      } else setMessage("尚无法核实提交结果，请保留原键并联系主管核对。");
    } catch {
      if (active.current) setMessage("回执暂不可用，请核对原操作，避免重复办理。");
    } finally {
      sending.current = false;
      if (active.current) setBusy(false);
    }
  }
  return (
    <section aria-label="员工资金办理" className="staff-funds">
      {pending && (
        <p role="status">
          有一项操作待核实。
          <button type="button" disabled={busy || locked} onClick={() => void execute()}>
            查询原操作回执
          </button>
        </p>
      )}
      {message && <p role="alert">{message}</p>}
      <fieldset disabled={locked || busy || !!pending}>
        <legend>付款与授权</legend>
        {r && <TermApproval review={r} submit={execute} labels={labels} />}
        <OwnerFunds
          actorID={data.actorID}
          caseID={data.caseID}
          finance={finance}
          labels={labels}
          submit={execute}
        />
        {finance.supplement && (
          <Supplement
            source={finance.supplement}
            labels={labels}
            submit={execute}
            caseID={data.caseID}
            version={finance.version}
          />
        )}
        {finance.administration && (
          <GrantDesk
            scope={finance.administration}
            teamID={data.teamID}
            caseID={data.caseID}
            submit={execute}
          />
        )}
      </fieldset>
    </section>
  );
}
