"use client";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { randomClientID } from "../../lib/client-id";
import { workActions } from "../../lib/finance/work-actions";
import type { WorkRow } from "../../server/finance/outflow-work";
import { api, amount, post, read, rejectedWrite } from "./desk-client";
import "./outflow-desk.css";

type Button = WorkRow["actions"][number];
type Saved = { operationKey: string; digest: string; action: string };
type Props = { actorID: number; caseID: number };
const labels: Record<string, string> = {
  amount: "本次金额（最小货币单位）",
  destination: "已核对的去向编号（UUID）",
  reference: "已归档的凭证编号（UUID）",
  reason: "办理原因",
  from: "争议起点（含，最小单位）",
  to: "争议终点（不含，最小单位）",
  expiresAt: "有效期至（本机时间）",
};
const statuses: Record<string, string> = {
  processing: "执行中",
  unknown: "结果未知，禁止重复执行",
  recorded: "已补证，待核实",
  verified: "已核实",
  reversed: "已冲正",
  failed: "已确认未执行",
};
export function OutflowDesk({ actorID, caseID }: Props) {
  const slot = ["hua.finance.outflow", actorID, caseID].join(".");
  const url = api + "/desk?caseID=" + caseID + "&view=outflows";
  const [rows, show] = useState<WorkRow[]>();
  const [pending, setPending] = useState(false);
  const [message, say] = useState("");
  const [busy, setBusy] = useState(false);
  const [checked, setChecked] = useState<WorkRow>();
  const [version, reload] = useState(0);
  const current = useRef<AbortController | null>(null);
  const locked = useRef(false);
  useEffect(() => {
    function clear() {
      current.current?.abort();
      current.current = null;
      show(undefined);
      setPending(false);
      setChecked(undefined);
    }
    async function load() {
      clear();
      if (document.hidden || !document.hasFocus()) return;
      const active = new AbortController();
      current.current = active;
      try {
        const data = await read(url, actorID, active.signal);
        if (active.signal.aborted || data.actorID !== actorID || data.caseID !== caseID) return;
        setPending(!!sessionStorage.getItem(slot));
        show(data.rows);
      } catch {
        if (active.signal.aborted) return;
        try {
          if (sessionStorage.getItem(slot)) setPending(true);
        } catch {
          say("浏览器无法保存原操作编号，已暂停办理。");
        }
      }
    }
    function hide() {
      say("");
      clear();
    }
    function visibility() {
      if (document.hidden) hide();
      else void load();
    }
    void load();
    window.addEventListener("blur", hide);
    window.addEventListener("focus", load);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", load);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clear();
      window.removeEventListener("blur", hide);
      window.removeEventListener("focus", load);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", load);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [actorID, caseID, url, slot, version]);

  async function act(input?: { choice: Button; fields: Record<string, string> }, row?: WorkRow) {
    const signal = current.current?.signal;
    if (!signal || signal.aborted || locked.current || document.hidden || !document.hasFocus())
      return;
    locked.current = true;
    setBusy(true);
    say("");
    let refresh = true;
    let submitted = false;
    try {
      const saved = sessionStorage.getItem(slot);
      if (saved && (row || input)) return;
      if (!input) {
        const original: Saved | undefined = saved
          ? JSON.parse(saved)
          : row?.lookup && { ...row.lookup, action: "start-outflow" };
        if (!original && row) {
          const fresh = await read(url, actorID, signal);
          if (
            signal.aborted ||
            !fresh.rows.some((r: WorkRow) => JSON.stringify(r) === JSON.stringify(row))
          )
            return;
          say("已复查该分项，仍需已归档的渠道凭证。");
          setChecked(row);
          refresh = false;
          return;
        }
        if (!original) return;
        const { operationKey, digest, action } = original;
        const link = api + "/receipt?operationKey=" + encodeURIComponent(operationKey);
        const headers = { "X-Finance-Intent-Digest": digest };
        const receipt = await read(link, actorID, signal, headers);
        if (receipt.operationKey !== operationKey || receipt.action !== action) throw Error();
        let result = "已查到原操作回执。";
        if (action === "start-outflow") {
          const attempt = await read(link + "&view=attempt", actorID, signal, headers);
          if (
            attempt.receipt.operationKey !== operationKey ||
            !Object.hasOwn(statuses, attempt.status)
          )
            throw Error();
          result = "原尝试 · " + statuses[attempt.status];
          if (row && attempt.status === "unknown" && !signal.aborted) {
            setChecked(row);
            refresh = false;
          }
        }
        if (signal.aborted) return;
        if (saved) sessionStorage.removeItem(slot);
        say(result);
        return;
      }
      const { choice, fields } = input;
      const { action, token } = choice;
      const operationKey = randomClientID();
      const intent = {
        protocol: "finance-work-v1",
        actorID,
        caseID,
        action,
        token,
        operationKey,
        fields,
      };
      const send = (path: string, body: object) =>
        fetch(path, {
          ...post(body),
          headers: { "Content-Type": "application/json", "X-Finance-Actor": String(actorID) },
          signal,
        });
      const preview = await send(api + "/desk", intent);
      if (!preview.ok) throw Error();
      const { digest } = await preview.json();
      if (typeof digest !== "string" || !/^[a-f0-9]{64}$/.test(digest)) throw Error();
      if (signal.aborted || document.hidden || !document.hasFocus() || sessionStorage.getItem(slot))
        return;
      sessionStorage.setItem(slot, JSON.stringify({ operationKey, digest, action }));
      submitted = true;
      const response = await send(api, { ...intent, digest });
      const data = await response.json();
      if (signal.aborted) return;
      if (response.ok && data.operationKey === operationKey && data.action === action) {
        sessionStorage.removeItem(slot);
        say(workActions[action] + "已登记，请核对最新进度。");
      } else if (rejectedWrite(response.status, data) && response.status !== 503) {
        sessionStorage.removeItem(slot);
        say("未办理，请核对最新版本、授权和凭证。");
      } else throw Error();
    } catch {
      if (!signal.aborted)
        say(
          !input || submitted
            ? "暂未查明结果，请用原操作查证，勿重复办理。"
            : "未提交，请核对最新进度、填写内容及授权。",
        );
    } finally {
      locked.current = false;
      setBusy(false);
      if (refresh && !signal.aborted) {
        show(undefined);
        reload((v) => v + 1);
      }
    }
  }
  function submit(e: FormEvent<HTMLFormElement>, choice: Button) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const fields: Record<string, string> = {};
    for (const name of choice.fields) {
      const value = String(data.get(name) ?? "").trim();
      fields[name] =
        name === "attemptKey"
          ? randomClientID()
          : name === "expiresAt"
            ? new Date(value).toISOString()
            : value;
    }
    void act({ choice, fields });
  }
  if (!pending && !rows?.length && !message) return null;
  return (
    <section className="outflow-desk" aria-label="退款与结算">
      <header>
        <h2>退款与结算</h2>
        <button type="button" disabled={busy} onClick={() => reload((v) => v + 1)}>
          刷新待办
        </button>
      </header>
      {message && <p role="status">{message}</p>}
      {pending ? (
        <button type="button" disabled={busy} onClick={() => void act()}>
          查证原操作
        </button>
      ) : (
        rows?.map((r, i) => (
          <article key={r.actions[0]?.token ?? i}>
            <header>
              <h3>{r.title}</h3>
              <strong>{r.status}</strong>
            </header>
            <dl>
              {Object.entries(r.metrics).map(([k, v]) => (
                <div key={k}>
                  <dt>{k}</dt>
                  <dd>{amount(v, r.currency)}</dd>
                </div>
              ))}
            </dl>
            {r.details.map((v, j) => (
              <p key={j}>{v}</p>
            ))}
            {(r.lookup || r.checkFirst) && (
              <button type="button" disabled={busy} onClick={() => void act(undefined, r)}>
                查证原尝试
              </button>
            )}
            {(!r.checkFirst || checked === r) &&
              r.actions.map((choice) => (
                <form
                  key={choice.action}
                  data-work={choice.action}
                  autoComplete="off"
                  method="post"
                  onSubmit={(e) => submit(e, choice)}
                >
                  {choice.fields
                    .filter((k) => k !== "attemptKey")
                    .map((k) => (
                      <label key={k}>
                        {labels[k]}
                        <input
                          name={k}
                          required
                          disabled={busy}
                          maxLength={k === "reason" ? 2000 : 36}
                          type={k === "expiresAt" ? "datetime-local" : "text"}
                          inputMode={["amount", "from", "to"].includes(k) ? "numeric" : undefined}
                        />
                      </label>
                    ))}
                  <button disabled={busy} type="submit">
                    {workActions[choice.action]}
                  </button>
                </form>
              ))}
          </article>
        ))
      )}
    </section>
  );
}
