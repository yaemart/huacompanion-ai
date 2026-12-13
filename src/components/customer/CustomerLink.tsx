"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { SubmitGrant } from "./grant-input";
import type { AccessTarget, AccessTrack } from "../../lib/customer-access";
import AccessManager from "./AccessManager";
import AccessCutover from "./AccessCutover";
type Verified = { customerID: number; maskedEmail: string; track: AccessTrack };
export default function CustomerLink({
  inquiryID,
  target,
  staffID,
  administrator = false,
  onDenied,
  beginWrite,
  onGrant,
  onUnavailable,
  confirmation,
  confirmedKey,
  standalone = false,
  writeLocked = false,
  onLookupUnavailable,
}: {
  inquiryID: string | number;
  target: AccessTarget;
  staffID: number;
  administrator?: boolean;
  onDenied: () => void;
  beginWrite: () => (() => void) | undefined;
  onGrant: SubmitGrant;
  onUnavailable: () => void;
  confirmation?: number;
  confirmedKey?: string;
  standalone?: boolean;
  writeLocked?: boolean;
  onLookupUnavailable?: () => void;
}) {
  const [email, setEmail] = useState(""),
    [account, setAccount] = useState<Verified>(),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false),
    [clearVersion, setClearVersion] = useState(0);
  const request = useRef<AbortController | null>(null);
  const mounted = useRef(true);
  const expired = useCallback((text = "登录身份已变化，请刷新页面重新登录") => {
    request.current?.abort();
    setClearVersion((value) => value + 1);
    setBusy(false);
    setAccount(undefined);
    setEmail("");
    setMessage(text);
  }, []);
  const denied = useCallback(() => {
    if (!mounted.current) return;
    expired();
    onDenied();
  }, [expired, onDenied]);
  useEffect(() => {
    mounted.current = true;
    const clear = () => expired("页面离开后资料已清除，请重新核验");
    const events = ["blur", "pagehide"];
    events.forEach((event) => window.addEventListener(event, clear));
    document.addEventListener("visibilitychange", clear);
    return () => {
      mounted.current = false;
      events.forEach((event) => window.removeEventListener(event, clear));
      document.removeEventListener("visibilitychange", clear);
      request.current?.abort();
    };
  }, [expired]);
  async function lookup() {
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setAccount(undefined);
    setMessage("");
    try {
      const r = await fetch("/api/customer/access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        signal: controller.signal,
        body: JSON.stringify({
          action: "resolve-account",
          email,
          target,
          expectedActorID: staffID,
        }),
      });
      if (controller.signal.aborted) return;
      if (r.status === 401 || r.status === 403) {
        denied();
        return;
      }
      if (standalone && r.status === 404) {
        (onLookupUnavailable ?? onUnavailable)();
        return;
      }
      if (!r.ok) throw Error("无法核验该客户或业务范围");
      const result = await r.json();
      if (!controller.signal.aborted) setAccount(result);
    } catch {
      if (!controller.signal.aborted) setMessage("无法核验该客户或业务范围，请重试");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <fieldset aria-busy={busy} disabled={writeLocked}>
      <legend>客户业务授权</legend>
      <p>
        目标：{target.kind === "service-case" ? "服务单" : "咨询"} #{target.id}
        。先核验已验证客户邮箱。
      </p>
      <label>
        客户已验证邮箱
        <input
          type="email"
          value={email}
          autoComplete="off"
          disabled={busy || !!account}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      <button type="button" disabled={busy || !!account || !email.trim()} onClick={lookup}>
        核验客户
      </button>
      <p role="status">{message}</p>
      {account && (
        <>
          <p>
            客户 #{account.customerID} · {account.maskedEmail} ·{" "}
            {account.track === "v1" ? "新授权" : "旧授权"}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() => {
              setAccount(undefined);
              setEmail("");
            }}
          >
            更换客户
          </button>
        </>
      )}
      {account?.track === "v1" ? (
        <AccessManager
          customerID={account.customerID}
          target={target}
          staffID={staffID}
          onExpired={denied}
          onGrant={onGrant}
          onUnavailable={onUnavailable}
          confirmation={confirmation}
          confirmedKey={confirmedKey}
        />
      ) : standalone ? (
        account?.track === "legacy" && <p>旧账户仅可查看转换预检；此入口不修改旧咨询关联。</p>
      ) : (
        <LegacyCustomerLink
          key={clearVersion + ":" + (account?.customerID ?? "unverified")}
          inquiryID={inquiryID}
          verifiedEmail={email}
          staffID={staffID}
          expectedCustomerID={account?.customerID}
          revokeOnly={!account}
          disabled={busy}
          onExpired={denied}
          onBusy={setBusy}
          beginWrite={beginWrite}
        />
      )}
      {administrator && !busy && account?.track === "legacy" && (
        <AccessCutover customerID={account.customerID} staffID={staffID} onExpired={denied} />
      )}
    </fieldset>
  );
}

function LegacyCustomerLink({
  inquiryID,
  verifiedEmail: email,
  staffID,
  onExpired,
  onBusy,
  expectedCustomerID,
  revokeOnly,
  disabled,
  beginWrite,
}: {
  inquiryID: string | number;
  verifiedEmail: string;
  staffID: number;
  onExpired: () => void;
  onBusy: (busy: boolean) => void;
  expectedCustomerID?: number;
  revokeOnly: boolean;
  disabled: boolean;
  beginWrite: () => (() => void) | undefined;
}) {
  const [reason, setReason] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  async function save(action: string) {
    const release = beginWrite();
    if (!release) return;
    setBusy(true);
    onBusy(true);
    setMessage("");
    try {
      const r = await fetch("/api/customer/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action,
          inquiryID,
          email,
          reason,
          expectedActorID: staffID,
          expectedCustomerID,
        }),
      });
      if (!mounted.current) return;
      if (r.status === 401 || r.status === 403) {
        onExpired();
        return;
      }
      const d = await r.json();
      if (mounted.current)
        setMessage(r.ok ? (action === "revoke" ? "关联已撤销" : "已关联验证客户") : d.error);
    } catch {
      setMessage("操作未完成，请重试");
    } finally {
      release();
      if (mounted.current) {
        setBusy(false);
        onBusy(false);
      }
    }
  }
  return (
    <fieldset>
      <legend>旧咨询关联管理</legend>
      <p>
        咨询 #{inquiryID}
        ：关联与撤销按整条咨询生效，覆盖现有及后续服务单，沿用旧查看与报价确认规则。
      </p>
      <p>未核验时仅可按邮箱定向撤销；停用账户也可撤销。关联须先核验并人工确认代表身份。</p>
      <p>仅在客户已完成邮箱验证，并人工核对其咨询身份后关联。相同邮箱不会自动关联历史记录。</p>
      <label>
        客户已验证邮箱
        <input type="email" value={email} readOnly />
      </label>
      <label>
        核验依据或撤销原因
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          minLength={10}
          maxLength={2000}
        />
      </label>
      <button
        type="button"
        disabled={disabled || busy || revokeOnly || !email || reason.trim().length < 10}
        onClick={() => save("link")}
      >
        确认核验并关联
      </button>
      <button
        type="button"
        disabled={disabled || busy || !email || reason.trim().length < 10}
        onClick={() => save("revoke")}
      >
        撤销关联
      </button>
      <p role="status">{message}</p>
    </fieldset>
  );
}
