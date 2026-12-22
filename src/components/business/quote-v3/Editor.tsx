import { prepareCopyContract, type CopySelection } from "./copy-contract";
import { randomClientID } from "../../../lib/client-id";
import { clearedCatalog } from "./copy-pricing";
import { useCopyCosts } from "./CopyCost";
import { useRef, useState, type Dispatch, type SetStateAction } from "react";
import { quoteCurrencies } from "../../../lib/business";
import type { StaffFrozenContracts } from "../../../server/business/quote-v3-staff-read";
import { newCopyDraft, newCopyLine, type CopyDraft, type CopyWork } from "./copy-draft";
import { refreshedAgreement, type Directory, type Choice } from "./copy-agreement";
import { CopyLineEditor } from "./CopyLineEditor";

export type CopyControls = {
  submit: (body: string) => Promise<"saved" | "pending" | "rejected" | "not-sent" | "blocked">;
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
  reload: () => void;
  data: StaffFrozenContracts;
  scopeChanged: (status: number) => void;
};
export function Editor({ data, work, setWork, locked, scopeChanged, submit, reload }: EditorProps) {
  const costs = useCopyCosts();
  const readers = useRef(new Map<string, () => CopySelection | undefined>());
  const [saveError, setSaveError] = useState("");
  const sequence = useRef(work?.draft.read?.seq ?? 0);
  const titleField = useRef<HTMLTextAreaElement>(null);
  const binding = [data.actorID, data.caseID, data.teamID, data.caseRevision].join(":");
  const draft =
    work?.binding === binding &&
    (work.draft.source
      ? data.quotes.some(
          (q) =>
            q.id === work.draft.source?.baseQuoteID &&
            q.updatedAt === work.draft.source.sourceUpdatedAt,
        )
      : !!data.finance && !data.quotes.length)
      ? work.draft
      : undefined;
  function replace(quote: StaffFrozenContracts["quotes"][number]) {
    if (locked || (draft && !window.confirm("放弃当前编辑，重新从选定报价另存？"))) return;
    setSaveError("");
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
  async function save() {
    if (locked || !draft || document.hidden || !document.hasFocus()) return;
    setSaveError("");
    let body: string;
    try {
      const intent = prepareCopyContract(
        draft,
        data,
        (line) => readers.current.get(line.key)?.(),
        randomClientID(),
      );
      body = JSON.stringify(intent);
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      setSaveError(
        /^(请|报价)/.test(message)
          ? message
          : "请核对合同文字、有效期、服务日期、各方职责、依据和收款说明。",
      );
      return;
    }
    const outcome = await submit(body);
    if (outcome === "saved" || outcome === "pending") {
      setWork((current) =>
        current?.binding === binding && current.draft.source === draft.source ? null : current,
      );
      if (outcome === "saved") reload();
    } else {
      const previous = Object.fromEntries(
        Object.entries(costs.rows)
          .filter(([, entry]) => entry.chosen)
          .map(([key, entry]) => [
            key,
            { ...entry, message: "请重新核验上次选择的成本版本，或明确改为成本未知。" },
          ]),
      );
      costs.setRows((current) => ({ ...previous, ...current }));
      setSaveError(
        outcome === "rejected"
          ? "本次未写入。请核对服务单版本、目录引用及合同内容后再保存。"
          : "本次未取得保存回执，请核对登录身份及未决请求。",
      );
    }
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
      <p>核对合同内容、各行责任和收款安排后，可保存为新版本。</p>
      {data.finance && !data.quotes.length && !draft && (
        <button
          type="button"
          disabled={locked}
          data-first-quote=""
          onClick={() => {
            setWork({
              binding,
              draft: {
                title: "",
                scope: "",
                included: "",
                excluded: "",
                terms: "",
                currency: "CNY",
                expiresAt: "",
                termsNote: "",
                lines: [newCopyLine()],
              },
            });
            requestAnimationFrame(() => titleField.current?.focus());
          }}
        >
          起草首份报价与付款计划
        </button>
      )}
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
        <fieldset key={draft.source?.baseQuoteID ?? "first"} disabled={locked}>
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
                  lines: current.lines.map((row) => ({ ...row, ...clearedCatalog })),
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
                selectionRef={(read) => {
                  if (read) readers.current.set(line.key, read);
                  else readers.current.delete(line.key);
                }}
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
          {data.finance && <p>新版本须重新审批报价和付款计划。不会沿用原批准或客户签认。</p>}
          {saveError && <p role="alert">{saveError}</p>}
          <button type="button" onClick={save}>
            {draft.source ? "保存新版报价" : "保存首份报价"}
          </button>
          <button type="button" onClick={discard}>
            放弃本次编辑
          </button>
        </fieldset>
      )}
    </section>
  );
}
