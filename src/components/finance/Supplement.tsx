import { useState } from "react";
import { quoteTime } from "../../lib/quote-time";
import type { StaffTerms } from "../../server/finance/staff-terms";
import { checkedDraft, makeRow, type Row } from "./draft";
import { TermsEditor } from "./TermsEditor";
import type { Submit } from "./StaffFunds";
export function Supplement({
  source,
  version,
  caseID,
  submit,
  labels,
}: {
  source: NonNullable<StaffTerms["supplement"]>;
  version: number;
  caseID: number;
  submit: Submit;
  labels: Map<string, string>;
}) {
  const [rows, setRows] = useState<Row[]>();
  const [error, setError] = useState("");
  const [expiry, setExpiry] = useState("");
  const fees = source.lines.map(({ lineId, sourceVersion: _sourceVersion, ...rest }) => ({
    ...rest,
    clientLineKey: lineId,
  }));
  function prepare() {
    if (!rows) return;
    try {
      const end = quoteTime(expiry);
      if (!(end > Date.now())) throw Error();
      const draft = checkedDraft(version, fees, rows);
      const lines = draft.lines.map(({ clientLineKey, ...row }, i) => ({
        ...row,
        lineId: clientLineKey,
        sourceVersion: source.lines[i].sourceVersion,
      }));
      void submit({
        action: "submit-terms",
        previousVersion: version,
        objectID: null,
        expectedRevision: 0,
        expiresAt: new Date(end).toISOString(),
        terms: { ...source, protocol: "finance-terms-v1", caseID, lines },
      });
    } catch {
      setError("请核对补签有效期、客户可见说明与每项分期金额。");
    }
  }
  if (!rows)
    return (
      <button type="button" data-supplement="" onClick={() => setRows(fees.map(makeRow))}>
        起草存量付款补签
      </button>
    );
  return (
    <section aria-label="存量付款补签">
      <p>沿用已确认的报价、金额与各方责任。这里只补充付款时限和退改说明，需独立审批及客户同意。</p>
      <label>
        补签有效期至（北京）
        <input type="datetime-local" value={expiry} onChange={(e) => setExpiry(e.target.value)} />
      </label>
      {rows.map((r, i) => (
        <div key={r.clientLineKey}>
          <h4>{labels.get(r.clientLineKey) ?? "费用 " + (i + 1)}</h4>
          <TermsEditor
            historical
            draft={r}
            onChange={(row) => setRows(rows.map((old, n) => (n === i ? row : old)))}
          />
        </div>
      ))}
      {error && <p role="alert">{error}</p>}
      <button type="button" onClick={prepare}>
        提交补签审批
      </button>
      <button type="button" onClick={() => setRows(undefined)}>
        放弃本次补签
      </button>
    </section>
  );
}
