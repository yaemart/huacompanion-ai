"use client";
import { useCallback, useState } from "react";
import type { AccessTarget, AccessTrack } from "../../lib/customer-access";
import AccessManager from "./AccessManager";
type Verified = { customerID: number; maskedEmail: string; track: AccessTrack };
export default function CustomerLink({
  inquiryID,
  target,
  staffID,
}: {
  inquiryID: string | number;
  target: AccessTarget;
  staffID: number;
}) {
  const [email, setEmail] = useState(""),
    [account, setAccount] = useState<Verified>(),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  const expired = useCallback(() => {
    setAccount(undefined);
    setEmail("");
    setMessage("登录身份已变化，请刷新页面重新登录");
  }, []);
  async function lookup() {
    setBusy(true);
    setAccount(undefined);
    setMessage("");
    try {
      const r = await fetch("/api/customer/access", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        cache: "no-store",
        body: JSON.stringify({
          action: "resolve-account",
          email,
          target,
          expectedActorID: staffID,
        }),
      });
      if (r.status === 401 || r.status === 403) {
        expired();
        return;
      }
      if (!r.ok) throw Error("无法核验该客户或业务范围");
      setAccount(await r.json());
    } catch {
      setMessage("无法核验该客户或业务范围，请重试");
    } finally {
      setBusy(false);
    }
  }
  return (
    <fieldset aria-busy={busy}>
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
          {account.track === "v1" ? (
            <AccessManager
              customerID={account.customerID}
              target={target}
              staffID={staffID}
              onExpired={expired}
            />
          ) : (
            <LegacyCustomerLink
              inquiryID={inquiryID}
              verifiedEmail={email}
              staffID={staffID}
              onExpired={expired}
              onBusy={setBusy}
            />
          )}
        </>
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
}: {
  inquiryID: string | number;
  verifiedEmail: string;
  staffID: number;
  onExpired: () => void;
  onBusy: (busy: boolean) => void;
}) {
  const [reason, setReason] = useState(""),
    [message, setMessage] = useState(""),
    [busy, setBusy] = useState(false);
  async function save(action: string) {
    setBusy(true);
    onBusy(true);
    setMessage("");
    try {
      const r = await fetch("/api/customer/links", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, inquiryID, email, reason, expectedActorID: staffID }),
      });
      if (r.status === 401 || r.status === 403) {
        onExpired();
        return;
      }
      const d = await r.json();
      setMessage(r.ok ? (action === "revoke" ? "关联已撤销" : "已关联验证客户") : d.error);
    } catch {
      setMessage("操作未完成，请重试");
    } finally {
      setBusy(false);
      onBusy(false);
    }
  }
  return (
    <fieldset>
      <legend>核验客户关联</legend>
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
        disabled={busy || !email || reason.trim().length < 10}
        onClick={() => save("link")}
      >
        确认核验并关联
      </button>
      <button
        type="button"
        disabled={busy || !email || reason.trim().length < 10}
        onClick={() => save("revoke")}
      >
        撤销关联
      </button>
      <p role="status">{message}</p>
    </fieldset>
  );
}
