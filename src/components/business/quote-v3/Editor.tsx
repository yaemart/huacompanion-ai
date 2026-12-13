import { useCopyCosts } from "./CopyCost";
import { useRef, type Dispatch, type SetStateAction } from "react";
import { quoteCurrencies } from "../../../lib/business";
import type { StaffFrozenContracts } from "../../../server/business/quote-v3-staff-read";
import { newCopyDraft, newCopyLine, type CopyDraft, type CopyWork } from "./copy-draft";
import { refreshedAgreement, type Directory, type Choice } from "./copy-agreement";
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
  const costs = useCopyCosts();
  const sequence = useRef(work?.draft.read?.seq ?? 0);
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
  function edit(apply: (current: CopyDraft) => CopyDraft) {
    setWork((current) =>
      !locked && current?.binding === binding && current.draft.source === draft?.source
        ? { binding, draft: apply(current.draft) }
        : current,
    );
  }
  function beginDirectoryRead(query: string) {
    const seq = ++sequence.current;
    return (directory: Directory | null, choices: Choice[], priceID: number | null) =>
      edit((current) => {
        const read = current.read && current.read.seq > seq ? current.read : { seq, directory };
        const names = new Map(read.directory?.members.map((m) => [m.key, m.name]));
        const lines = current.lines.map((row) => {
          let checked = row.checked;
          if (row.query === query && seq >= (checked?.seq ?? 0))
            checked = { seq, choices, priceID };
          if (checked && read.directory) {
            const kind =
              row.fulfillment === "direct"
                ? "staff:"
                : row.fulfillment === "supplier"
                  ? "provider:"
                  : "";
            const eligible = checked.choices.filter((c) => {
              const subject = c.key.split("/")[1];
              return subject.startsWith(kind) && names.get(subject) === c.name;
            });
            checked = { ...checked, choices: eligible };
          }
          const agreement =
            row.agreement && read.directory
              ? refreshedAgreement(row.agreement, read.directory, checked?.choices)
              : row.agreement;
          const pricing = row.pricing?.priceID === checked?.priceID ? row.pricing : undefined;
          return { ...row, checked, agreement, pricing };
        });
        return { ...current, read, lines };
      });
  }
  function update(fields: Partial<CopyDraft>) {
    edit((current) => ({ ...current, ...fields }));
  }
  function focusLine(key: string) {
    requestAnimationFrame(() => document.getElementById(`copy-fee-${key}`)?.focus());
  }
  function addLine() {
    if (!draft || draft.lines.length >= 30) return;
    const line = newCopyLine();
    edit((current) =>
      current.lines.length < 30 ? { ...current, lines: [...current.lines, line] } : current,
    );
    focusLine(line.key);
  }
  function removeLine(index: number) {
    if (!draft || draft.lines.length <= 1) return;
    const target = draft.lines[index];
    const neighbor = draft.lines[index + 1] ?? draft.lines[index - 1];
    edit((current) =>
      current.lines.length > 1
        ? { ...current, lines: current.lines.filter((row) => row.key !== target.key) }
        : current,
    );
    focusLine(neighbor.key);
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
              onChange={(e) => {
                const currency = e.target.value as CopyDraft["currency"];
                edit((current) => ({
                  ...current,
                  currency,
                  lines: current.lines.map((row) => ({
                    ...row,
                    pricing: undefined,
                    query: undefined,
                    checked: undefined,
                  })),
                }));
              }}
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
                costs={data.manager && !locked ? costs : undefined}
                directory={draft.read?.directory ?? null}
                beginDirectoryRead={beginDirectoryRead}
                scopeChanged={scopeChanged}
                update={(fields) =>
                  edit((current) => ({
                    ...current,
                    lines: current.lines.map((row) =>
                      row.key === line.key ? { ...row, ...fields } : row,
                    ),
                  }))
                }
              />
              <button
                type="button"
                disabled={draft.lines.length <= 1}
                aria-label={`移除费用 ${i + 1}`}
                onClick={() => removeLine(i)}
              >
                移除费用行
              </button>
            </fieldset>
          ))}
          <button type="button" disabled={draft.lines.length >= 30} onClick={addLine}>
            添加费用行
          </button>
          <button type="button" onClick={discard}>
            放弃本次编辑
          </button>
        </fieldset>
      )}
    </section>
  );
}
