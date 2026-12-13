import { useEffect, useRef, useState } from "react";
import type { StaffFrozenContracts } from "../../../server/business/quote-v3-staff-read";
import type { readQuoteV3Private } from "../../../server/business/quote-v3-projection";
import type { QuoteV3ReviewSets, QuoteV3StaffCommand } from "../../../lib/quote-v3-types";
import { quoteV3RoleKeys } from "../../../lib/quote-v3-types";
import { randomClientID } from "../../../lib/client-id";
import type { CopyControls } from "./Editor";
import { roleLabels } from "./copy-agreement";
import { money } from "./copy-pricing";

type Checklist = NonNullable<Awaited<ReturnType<typeof readQuoteV3Private>>["checklist"]>;
type Quote = StaffFrozenContracts["quotes"][number];
type Decision = Pick<
  Extract<QuoteV3StaffCommand, { action: "review" }>,
  "decision" | "reason" | "selfReview" | "confirmations"
>;
type Props = Pick<CopyControls, "locked" | "submit"> & {
  data: StaffFrozenContracts;
  quote: Quote;
  settled: (message: string) => void;
  scopeChanged: (status: number) => void;
};
const labels = {
  responsibility: "已核对六方责任和依据",
  priceAdjustment: "已核对调价及对客说明",
  collection: "已核对代收安排和受益方",
  unknownCost: "明确接受本行成本未知",
};
type Group = keyof QuoteV3ReviewSets;
const groups = Object.keys(labels) as Group[];

export function Review({ data, quote, locked, submit, settled, scopeChanged }: Props) {
  const [material, setMaterial] = useState<Checklist & { draft?: Decision }>();
  const unsent = useRef<Decision | undefined>(undefined);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState("");
  const request = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => request.current?.abort();
  }, []);
  useEffect(() => {
    if (locked) {
      request.current?.abort();
      setMaterial(undefined);
      setReading(false);
    }
  }, [locked]);

  const self = quote.isAuthor;
  const canReview = data.manager && (!self || data.admin);
  async function load() {
    if (locked || !canReview || document.hidden || !document.hasFocus()) return;
    request.current?.abort();
    const attempt = new AbortController();
    request.current = attempt;
    setReading(true);
    setError("");
    const query = new URLSearchParams({
      resource: "review-checklist",
      expectedActorID: String(data.actorID),
      caseID: String(data.caseID),
      expectedCaseRevision: String(data.caseRevision),
      quote: String(quote.id),
      expectedQuoteUpdatedAt: quote.updatedAt,
    });
    try {
      const response = await fetch("/api/business/quotes-v3?" + query, {
        cache: "no-store",
        redirect: "error",
        signal: attempt.signal,
        headers: { "X-Quote-Team": String(data.teamID) },
      });
      if (attempt.signal.aborted) return;
      if ([401, 403, 404, 409].includes(response.status)) return scopeChanged(response.status);
      if (!response.ok) throw Error();
      const m: Checklist = await response.json();
      if (
        m.actorID !== data.actorID ||
        m.caseID !== data.caseID ||
        m.teamID !== data.teamID ||
        m.caseRevision !== data.caseRevision ||
        m.quote !== quote.id ||
        m.updatedAt !== quote.updatedAt ||
        m.fingerprint !== quote.contractFingerprint ||
        m.selfReview !== self ||
        !groups.every((group) => Array.isArray(m.required[group])) ||
        m.lines.length !== quote.lines.length ||
        !m.lines.every((line, i) => line.lineId === quote.lines[i].lineId)
      )
        throw Error();
      if (!attempt.signal.aborted) {
        setMaterial({ ...m, draft: unsent.current });
        unsent.current = undefined;
      }
    } catch {
      if (!attempt.signal.aborted) setError("审核材料暂时不可用，请重新核对。");
    } finally {
      if (!attempt.signal.aborted) setReading(false);
    }
  }

  async function write(decision?: Decision) {
    if (locked || document.hidden || !document.hasFocus()) return;
    const body = {
      protocol: "quote-v3",
      action: decision ? "review" : "submit-review",
      expectedActorID: data.actorID,
      caseID: data.caseID,
      expectedCaseRevision: data.caseRevision,
      quote: quote.id,
      expectedQuoteUpdatedAt: quote.updatedAt,
      operationKey: randomClientID(),
      ...decision,
    };
    const result = await submit(JSON.stringify(body));
    if (result === "saved") settled(decision ? "已记录审核决定。" : "报价已提交审核。");
    else if (result === "rejected") settled("本次未写入，请核对最新报价和原引用。");
    else if (result === "not-sent") {
      unsent.current = decision;
      setMaterial(undefined);
      setError("暂时无法提交。请重新核对，原审核输入可在核验后继续使用。");
    } else if (result === "blocked") setError("暂时无法提交，请核对身份及未决请求。");
  }
  if (quote.reviewStatus === "approved") return null;
  if (quote.reviewStatus === "rejected") return <p>如需修订，请另存新版后重新送审。</p>;
  return (
    <section aria-label="报价审核">
      {quote.reviewStatus === null ? (
        data.canSubmitReview && (
          <button type="button" disabled={locked} onClick={() => void write()}>
            提交审核
          </button>
        )
      ) : !canReview ? (
        <p>请由另一位主管审核此报价。</p>
      ) : material && !locked ? (
        <ReviewDecision material={material} quote={quote} write={write} />
      ) : (
        <button type="button" disabled={locked || reading} onClick={load}>
          {reading ? "正在读取审核材料…" : "核对审核材料"}
        </button>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}

function ReviewDecision({
  material,
  quote,
  write,
}: {
  material: Checklist & { draft?: Decision };
  quote: Quote;
  write: (decision: Decision) => Promise<void>;
}) {
  const [confirmations, setConfirmed] = useState<QuoteV3ReviewSets>(
    material.draft?.confirmations ?? {
      responsibility: [],
      priceAdjustment: [],
      collection: [],
      unknownCost: [],
    },
  );
  const [exception, setException] = useState(material.draft?.selfReview ?? false);
  const [reason, setReason] = useState(material.draft?.reason ?? "");
  const ready =
    /[^\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\s\u2800]/u.test(reason) &&
    reason.isWellFormed() &&
    !reason.includes("\u0000") &&
    reason.length <= 2000 &&
    (!material.selfReview || exception);
  const complete = groups.every((group) =>
    material.required[group].every((id) => confirmations[group].includes(id)),
  );
  function toggle(group: Group, id: string, checked: boolean) {
    setConfirmed((old) => ({
      ...old,
      [group]: checked ? [...old[group], id] : old[group].filter((v) => v !== id),
    }));
  }
  function decide(decision: Decision["decision"]) {
    if (ready && (decision === "rejected" || complete))
      void write({ decision, reason, selfReview: exception, confirmations });
  }
  return (
    <fieldset>
      <legend>主管审核清单</legend>
      {material.lines.map((row, index) => (
        <fieldset key={row.lineId}>
          <legend>
            第 {index + 1} 项 · {quote.lines[index].label}
          </legend>
          {quoteV3RoleKeys.map((role) => (
            <p key={role}>
              {roleLabels[role]}依据：{row.basis[role]}
            </p>
          ))}
          {row.adjustmentReason && <p>内部调价原因：{row.adjustmentReason}</p>}
          {row.collectionReason && <p>内部代收原因：{row.collectionReason}</p>}
          {row.beneficiaryBasis && <p>受益方依据：{row.beneficiaryBasis}</p>}
          <p>
            {row.costMinor === null
              ? "预计成本待核对"
              : "本行预计成本：" + money(row.costMinor, quote.currency)}
          </p>
          {groups
            .filter((group) => material.required[group].includes(row.lineId))
            .map((group) => (
              <label key={group}>
                <input
                  type="checkbox"
                  data-confirmation={group}
                  checked={confirmations[group].includes(row.lineId)}
                  onChange={(e) => toggle(group, row.lineId, e.target.checked)}
                />
                {labels[group]}
              </label>
            ))}
        </fieldset>
      ))}
      {material.selfReview && (
        <label>
          <input
            type="checkbox"
            name="selfReview"
            checked={exception}
            onChange={(e) => setException(e.target.checked)}
          />
          使用管理员自审例外
        </label>
      )}
      <label>
        {material.selfReview ? "自审例外原因（必填）" : "审核意见（必填）"}
        <textarea maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} />
      </label>
      <button type="button" disabled={!ready || !complete} onClick={() => decide("approved")}>
        批准报价
      </button>
      <button type="button" disabled={!ready} onClick={() => decide("rejected")}>
        退回报价
      </button>
    </fieldset>
  );
}
