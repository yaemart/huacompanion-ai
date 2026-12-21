import { useState, useEffect, useRef } from "react";
import { DeliveryPanel, Schedule, statusText, Stage } from "../delivery/DeliveryPanel";
import { useDelivery, type StaffView } from "../delivery/useDelivery";
import { publicLine } from "../customer/quote-v3/Read";
import type { listPendingDeliveries } from "../../server/delivery/pending";

type Item = Extract<StaffView, { state: "itemized" }>["items"][number];
function nextStep(i: Item) {
  if (i.archived) return "原项已封存，按已签认合同核对余量。";
  if (i.amendmentPending) return "变更待签认，暂不可继续。";
  if (i.status === "disputed") return "先联系售后核对争议和已完成部分。";
  if (i.status === "paused")
    return i.pauseAction === "release-reservation"
      ? "原预留失效，请释放后重新安排。"
      : "复核资格、容量和暂停原因，再重新安排。";
  if (i.status === "pending")
    return i.arrangement === "confirmed" && i.payment === "pending"
      ? "资源已确认，待核实安排前的付款条件。暂不向客户公布安排。"
      : "核对执行方资格和可用容量，再预留时段。";
  if (i.status === "reserved") return "预留尚未落实，请核实资源和执行人。";
  if (i.status === "ready") return "按约定时间复核开工条件。";
  if (i.status === "in-progress") return "记录本次执行数量和结果。";
  if (i.status === "delivered") return "等待客户验收或提出争议。";
  return "本项已结，请核对其他子项及售后。";
}
export function StaffDelivery({ caseID, staffID }: { caseID: number; staffID: number }) {
  const c = useDelivery(caseID, staffID, true);
  const v = c.view && "actorID" in c.view ? c.view : null;
  return (
    <DeliveryPanel control={c} zh>
      {v && (
        <>
          <h2>{v.title} · 分项交付</h2>
          {v.state === "review" ? (
            <p>暂无可建项的已确认合同，请先核对原报价与回执。</p>
          ) : v.state === "pending" ? (
            <>
              <h3>待建项 · 共 {v.lines.length} 项</h3>
              {v.lines.map((line) => publicLine(line, line.priceSnapshot.currency, true))}
              {v.canItemize ? (
                <button
                  type="button"
                  data-action="itemize"
                  onClick={() =>
                    void c.open((next) =>
                      "state" in next && next.state === "pending" && next.target
                        ? {
                            label: "一次生成全部 " + next.lines.length + " 项，保留已确认的原合同",
                            intent: next.target,
                          }
                        : undefined,
                    )
                  }
                >
                  核对并一次建全
                </button>
              ) : (
                <p>仅当前负责人可建项，你可查看已确认的约定。</p>
              )}
            </>
          ) : (
            <div data-progress="">
              <Stage stage={v.stage} zh />
              {v.readOnly && <p>历史或已结案服务单，仅供查阅。</p>}
              {v.items.map((i) => (
                <article key={i.itemID}>
                  <h3>
                    {i.label} · {statusText(i.status, true)}
                  </h3>
                  <p>
                    执行方 · {i.line.responsibilitySnapshot.execution.name} · 售后 ·{" "}
                    {i.line.responsibilitySnapshot.aftercare.name}
                  </p>
                  <p>
                    已做 {i.done} / {i.total} {i.unit === "minute" ? "分钟" : "次"}
                  </p>
                  <Schedule value={i.schedule} zh />
                  {!v.readOnly && <p>{nextStep(i)}</p>}
                  {publicLine(i.line, i.line.priceSnapshot.currency, true)}
                </article>
              ))}
            </div>
          )}
        </>
      )}
    </DeliveryPanel>
  );
}
type Page = Awaited<ReturnType<typeof listPendingDeliveries>>;
export function PendingDeliveries({
  navigate,
  staffID,
}: {
  navigate: () => boolean;
  staffID: number;
}) {
  const [page, setPage] = useState<Page>(),
    [error, setError] = useState(false);
  const seq = useRef(0);
  async function load(cursor?: number) {
    const stamp = ++seq.current;
    setPage(undefined);
    setError(false);
    try {
      const readPage = async () => {
        const response = await fetch(
          "/api/business/delivery?limit=10" + (cursor ? "&cursor=" + cursor : ""),
          { cache: "no-store", headers: { "X-Delivery-Actor": String(staffID) } },
        );
        if (!response.ok) throw Error();
        return response.json() as Promise<Page>;
      };
      const data = await readPage();
      if (stamp !== seq.current) return;
      // Recheck the entire visible scope, including the count, following a delayed response.
      const current = await readPage();
      if (JSON.stringify(data) !== JSON.stringify(current)) throw Error();
      if (stamp === seq.current) setPage(current);
    } catch {
      if (stamp === seq.current) setError(true);
    }
  }
  useEffect(() => {
    function hide() {
      seq.current++;
      setPage(undefined);
      setError(false);
    }
    function visibility() {
      if (document.hidden) hide();
    }
    window.addEventListener("blur", hide);
    window.addEventListener("pagehide", hide);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      seq.current++;
      window.removeEventListener("blur", hide);
      window.removeEventListener("pagehide", hide);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, []);
  return (
    <section aria-label="待建项">
      <button onClick={() => void load()}>待建项{page && " · " + page.total}</button>
      {error && <p role="alert">暂时无法核实待建项清单。</p>}
      {page && (
        <>
          <ul>
            {page.rows.map((r) => (
              <li key={r.caseID}>
                <a
                  href={"/business-center?id=" + r.caseID}
                  onClick={(e) => {
                    if (!navigate()) e.preventDefault();
                  }}
                >
                  {r.title} · #{r.caseID}
                </a>
              </li>
            ))}
          </ul>
          {page.nextCursor && <button onClick={() => void load(page.nextCursor!)}>下一页</button>}
        </>
      )}
    </section>
  );
}
