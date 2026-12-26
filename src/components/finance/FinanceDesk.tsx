"use client";
import { OutflowDesk } from "./OutflowDesk";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { randomClientID } from "../../lib/client-id";
import type { DeskView } from "../../server/finance/desk";
import { VerifyPayment } from "./VerifyPayment";
import { Allocate, Transfers } from "./Allocate";
import { Corrections } from "./Corrections";
import { Reconcile } from "./Reconcile";
import { api, read, post, rejectedWrite, type Intent } from "./desk-client";

async function login(e: FormEvent<HTMLFormElement>) {
  e.preventDefault();
  const form = e.currentTarget;
  const body = Object.fromEntries(new FormData(form));
  const button = form.querySelector("button")!;
  button.disabled = true;
  try {
    const res = await fetch("/api/staff/login", post(body));
    if (res.ok) {
      location.reload();
      return;
    }
  } catch {}
  button.disabled = false;
  form.reset();
  form.querySelector("output")!.textContent = "未能登录，请核实员工账号和密码。";
}
export function FinanceDesk({ actorID, caseID }: { actorID?: number; caseID?: number }) {
  return (
    <main className="finance-center">
      <header>
        <p>华伴 · 资金管理</p>
        <h1>财务工作台</h1>
      </header>
      {!actorID ? (
        <form
          method="post"
          action="/api/staff/login"
          ref={(form) => {
            if (form) form.dataset.nativeLogin = "";
          }}
          onSubmit={login}
        >
          <h2>财务人员登录</h2>
          <p>使用有财务角色的员工账号。登录后仍需服务单与收款方授权。</p>
          <label>
            员工邮箱
            <input type="email" name="email" autoComplete="username" required />
          </label>
          <label>
            密码
            <input type="password" name="password" autoComplete="current-password" required />
          </label>
          <button>登录财务工作台</button>
          <output role="alert" />
        </form>
      ) : (
        <>
          <form className="finance-search" action="/finance-center">
            <label>
              服务单编号
              <input
                name="id"
                type="number"
                min="1"
                max="2147483647"
                required
                defaultValue={caseID}
              />
            </label>
            <button>读取服务单</button>
            <span>员工 #{actorID}</span>
            <button
              type="button"
              onClick={async () => {
                if ((await fetch("/api/staff/logout", post({}))).ok)
                  location.replace("/finance-center");
              }}
            >
              退出登录
            </button>
          </form>
          {caseID && (
            <OutflowDesk key={"out." + actorID + "." + caseID} actorID={actorID} caseID={caseID} />
          )}
          {caseID && <Workspace key={actorID + "." + caseID} actorID={actorID} caseID={caseID} />}
        </>
      )}
    </main>
  );
}

function Workspace({ actorID, caseID }: { actorID: number; caseID: number }) {
  const [loaded, setView] = useState<{ view: DeskView; signal: AbortSignal }>();
  const view = loaded?.view;
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const active = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const slot = ["hua.finance.desk", actorID, caseID].join(".");
  const url = api + "/desk?caseID=" + caseID;
  useEffect(() => {
    function clear() {
      active.current?.abort();
      active.current = null;
      setView(undefined);
      setPending(false);
    }
    async function load() {
      clear();
      if (document.hidden) return;
      const controller = new AbortController();
      active.current = controller;
      try {
        const data: DeskView = await read(url, actorID, controller.signal);
        if (controller.signal.aborted) return;
        if (data.actorID !== actorID || data.caseID !== caseID) throw Error();
        setPending(!!sessionStorage.getItem(slot));
        setView({ view: data, signal: controller.signal });
      } catch {
        if (!controller.signal.aborted)
          setMessage("入款及对账暂时无法读取，请核对登录身份、服务单编号及当前授权。");
      }
    }
    const visibility = () => (document.hidden ? clear() : void load());
    void load();
    window.addEventListener("blur", clear);
    window.addEventListener("focus", load);
    window.addEventListener("pagehide", clear);
    window.addEventListener("pageshow", load);
    document.addEventListener("visibilitychange", visibility);
    return () => {
      clear();
      window.removeEventListener("blur", clear);
      window.removeEventListener("focus", load);
      window.removeEventListener("pagehide", clear);
      window.removeEventListener("pageshow", load);
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [actorID, caseID, url, slot, refresh]);
  function reload(text: string) {
    active.current?.abort();
    setView(undefined);
    setMessage(text);
    setRefresh((v) => v + 1);
  }
  async function execute(intent?: Intent) {
    const signal = loaded?.signal;
    if (
      !view ||
      !signal ||
      signal.aborted ||
      document.hidden ||
      !document.hasFocus() ||
      writing.current
    )
      return;
    writing.current = true;
    setBusy(true);
    setMessage("");
    let sent = false;
    try {
      const stored = sessionStorage.getItem(slot);
      if ((stored && intent) || (!stored && !intent)) {
        reload("请先核对待办状态。");
        return;
      }
      const operationKey = stored ? JSON.parse(stored).operationKey : randomClientID();
      let response: Response;
      if (intent) {
        const latest = await read(url, actorID, signal);
        if (JSON.stringify(latest) !== JSON.stringify(view)) {
          reload("资金或权限已变化，请按新版本重新核对。");
          return;
        }
        const body = {
          ...intent,
          protocol: "finance-v1",
          operationKey,
          expectedActorID: actorID,
          caseID,
          expectedCaseRevision: view.caseRevision,
        };
        if (intent.action === "request-correction") {
          const preview = await fetch(api + "/desk", { ...post(body), signal });
          if (!preview.ok) {
            reload("无法核对更正影响，请检查原单、目标单和双方权限。");
            return;
          }
          Object.assign(body, await preview.json());
        }
        const hash = await crypto.subtle.digest(
          "SHA-256",
          new TextEncoder().encode(JSON.stringify(body)),
        );
        const digest = Array.from(new Uint8Array(hash), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join("");
        if (
          signal.aborted ||
          document.hidden ||
          !document.hasFocus() ||
          sessionStorage.getItem(slot)
        )
          return;
        sessionStorage.setItem(slot, JSON.stringify({ operationKey, digest }));
        setPending(true);
        sent = true;
        response = await fetch(api, post(body));
      } else {
        response = await fetch(api + "/receipt?operationKey=" + encodeURIComponent(operationKey), {
          signal,
          cache: "no-store",
          headers: { "X-Finance-Actor": String(actorID) },
        });
      }
      const result = await response.json();
      const ok =
        response.ok &&
        result.operationKey === operationKey &&
        (!intent || result.action === intent.action);
      const rejected = intent && rejectedWrite(response.status, result);
      if (!ok && !rejected) {
        if (signal.aborted) return;
        setMessage("结果尚未确认。请查询原操作回执，仍无法确认时联系主管人工核对。");
        return;
      }
      // Blur invalidates the rendered data, not the outcome of an already sent command.
      if (JSON.parse(sessionStorage.getItem(slot) ?? "null")?.operationKey !== operationKey) return;
      sessionStorage.removeItem(slot);
      if (signal.aborted) {
        if (active.current && !document.hidden && document.hasFocus())
          reload("原操作状态已更新，请核对最新账本。");
        return;
      }
      reload(
        ok ? "已核实操作回执，正在重新读取账本。" : "本次未写入，请核对权限、版本、余额及凭证。",
      );
    } catch {
      if (!signal.aborted) {
        if (sent || !intent)
          setMessage("结果不明，请先核对原回执。无法确认时请人工核对，勿重复提交。");
        else reload("提交前复核失败，请核实身份及浏览器存储权限。");
      }
    } finally {
      writing.current = false;
      setBusy(false);
    }
  }
  const props = loaded ? { ...loaded, submit: execute } : null;
  return (
    <>
      {message && <p role="status">{message}</p>}
      {!props ? (
        <button disabled={busy} onClick={() => reload("")}>
          重新读取
        </button>
      ) : pending ? (
        <section>
          <h2>有一项操作待确认</h2>
          <p>请在原标签页查询回执。未取得确切结果时请人工核对，不要再次提交。</p>
          <button data-recover="" disabled={busy} onClick={() => void execute()}>
            查询原操作回执
          </button>
        </section>
      ) : (
        <fieldset disabled={busy}>
          <legend>
            服务单 #{caseID} · 第 {props.view.caseRevision} 版
          </legend>
          <nav>
            {[
              "待核入款",
              "资金分配",
              "改约转用",
              "调账更正",
              ...(props.view.reconcile.length ? ["每日对账"] : []),
            ].map((name, i) => (
              <a key={name} href={"#desk-" + i}>
                {name}
              </a>
            ))}
          </nav>
          <VerifyPayment {...props} />
          <Allocate {...props} />
          <Transfers {...props} />
          <Corrections {...props} />
          <Reconcile {...props} />
        </fieldset>
      )}
    </>
  );
}
