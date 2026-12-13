import { useRef, type Dispatch, type SetStateAction } from "react";
import { quoteCurrencies } from "../../../lib/business";
import type { StaffFrozenContracts } from "../../../server/business/quote-v3-staff-read";
import { newCopyDraft, type CopyDraft, type CopyWork } from "./copy-draft";
import { CopyLineEditor } from "./CopyLineEditor";

export type CopyControls = {
  work: CopyWork | null;
  setWork: Dispatch<SetStateAction<CopyWork | null>>;
  locked: boolean;
};
const texts = {
  title: "新版报价标题",
  scope: "服务范围",
  included: "包含项目",
  excluded: "不含项目",
  terms: "变更与取消条款",
  termsNote: "新版条款来源说明",
} as const;
type EditorProps = CopyControls & {
  data: StaffFrozenContracts;
  scopeChanged: (status: number) => void;
};
export function Editor({ data, work, setWork, locked, scopeChanged }: EditorProps) {
  const titleField = useRef<HTMLTextAreaElement>(null);
  const binding = [data.actorID, data.caseID, data.teamID, data.caseRevision].join(":");
  const draft =
    work?.binding === binding &&
    data.quotes.some(
      (q) =>
        q.id === work.draft.source.baseQuoteID && q.updatedAt === work.draft.source.sourceUpdatedAt,
    )
      ? work.draft
      : undefined;
  function replace(quote: StaffFrozenContracts["quotes"][number]) {
    if (locked || (draft && !window.confirm("放弃当前编辑，重新从选定报价另存？"))) return;
    setWork({ binding, draft: newCopyDraft(quote) });
    requestAnimationFrame(() => titleField.current?.focus());
  }
  function discard() {
    if (window.confirm("放弃当前新版报价的编辑？")) setWork(null);
  }
  function update(fields: Partial<CopyDraft>) {
    setWork((current) =>
      current?.binding === binding && current.draft === draft
        ? { binding, draft: { ...current.draft, ...fields } }
        : current,
    );
  }
  return (
    <section className="support-panel frozen-quote" aria-label="另存报价新版">
      <h2>准备新版报价</h2>
      <p>编辑内容仅在本页保留。生成新版本还需完成责任、收款与成本核对。</p>
      {data.quotes.map((q) => (
        <div key={q.id}>
          第 {q.revision} 版 · {q.title}{" "}
          <button
            type="button"
            disabled={locked}
            aria-label={`从第 ${q.revision} 版「${q.title}」另存新版`}
            onClick={() => replace(q)}
          >
            另存新版
          </button>
        </div>
      ))}
      {work && !draft && <p role="status">服务单或来源版本已变化，请重新选择报价。</p>}
      {draft && (
        <fieldset key={draft.source.baseQuoteID} disabled={locked}>
          <legend>编辑新版内容</legend>
          <p>请逐项核对服务窗口，再选择目录价格与执行方。</p>
          {(Object.keys(texts) as (keyof typeof texts)[]).map((k) => (
            <label key={k}>
              {texts[k]}
              <textarea
                required
                ref={k === "title" ? titleField : undefined}
                aria-label={texts[k]}
                value={draft[k]}
                onChange={(e) => update({ [k]: e.target.value })}
              />
            </label>
          ))}
          <label>
            有效至（北京时间）
            <input
              type="datetime-local"
              step=".001"
              required
              value={draft.expiresAt}
              onChange={(e) => update({ expiresAt: e.target.value })}
            />
          </label>
          <label>
            报价币种
            <select
              value={draft.currency}
              onChange={(e) => update({ currency: e.target.value as CopyDraft["currency"] })}
            >
              {quoteCurrencies.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
          </label>
          {draft.lines.map((line, i) => (
            <fieldset key={line.key}>
              <legend>费用 {i + 1}</legend>
              <CopyLineEditor
                key={draft.currency}
                line={line}
                currency={draft.currency}
                context={data}
                scopeChanged={scopeChanged}
                update={(next) =>
                  update({ lines: draft.lines.map((row) => (row.key === line.key ? next : row)) })
                }
              />
            </fieldset>
          ))}
          <button type="button" onClick={discard}>
            放弃本次编辑
          </button>
        </fieldset>
      )}
    </section>
  );
}
