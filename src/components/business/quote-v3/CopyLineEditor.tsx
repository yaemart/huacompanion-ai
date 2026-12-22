import { CopyCost, costContext, type CostBook } from "./CopyCost";
import { CopyPricing } from "./CopyPricing";
import { TermsEditor } from "../../finance/TermsEditor";
import { paymentBasis, aligned, makeRow } from "../../finance/draft";
import { clearedCatalog, newPricing, priceForPreview } from "./copy-pricing";
import { CopyAgreement } from "./CopyAgreement";
import {
  blankRole,
  emptyAgreement,
  sameChoice,
  type Choice,
  type Directory,
} from "./copy-agreement";
import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ChangeEvent,
  type Ref,
} from "react";
import { CopyCatalogFields } from "./CopyCatalogFields";
import { quoteTime } from "../../../lib/quote-time";
import type { quoteCatalogOptions } from "../../../server/business/quote-v3-catalog";
import type { StaffFrozenContracts } from "../../../server/business/quote-v3-staff-read";
import type { CopyLine } from "./copy-draft";

import type { CopySelection } from "./copy-contract";
type Options = Awaited<ReturnType<typeof quoteCatalogOptions>>;
function executionChoice({
  id,
  subject,
  catalogReference: reference,
}: Options["capabilities"][number]) {
  return { key: `cap:${id}/${subject.kind}:${subject.id}`, name: subject.name, reference };
}
type LineEditorProps = {
  selectionRef: Ref<() => CopySelection | undefined>;
  costs?: CostBook;
  directory: Directory | null;
  beginDirectoryRead: (
    query: string,
  ) => (next: Directory | null, executors: Choice[], priceID: number | null) => void;
  line: CopyLine;
  update: (fields: Partial<CopyLine>) => void;
  context: StaffFrozenContracts;
  currency: string;
  scopeChanged: (status: number) => void;
};
export function CopyLineEditor({
  line,
  selectionRef,
  costs,
  update,
  context,
  currency,
  scopeChanged,
  directory,
  beginDirectoryRead,
}: LineEditorProps) {
  const [options, setOptions] = useState<Options>();
  const [capability, setCapability] = useState("");
  const [message, setMessage] = useState("");
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);
  const invalidate = () => {
    active.current?.abort();
    setOptions(undefined);
    setCapability("");
    setMessage("");
  };
  function field(key: "label" | "quantity" | "startsAt" | "endsAt") {
    return {
      value: line[key],
      onChange(event: ChangeEvent<HTMLInputElement>) {
        const windowChanged = key === "startsAt" || key === "endsAt";
        if (windowChanged) invalidate();
        update({ [key]: event.target.value, ...(windowChanged && clearedCatalog) });
      },
    };
  }
  async function lookup() {
    invalidate();
    if (!line.productKey || !line.actionCode || !line.unit || !line.language || !line.fulfillment) {
      setMessage("请先选齐目录产品、服务动作、计费单位、服务语言和执行方式。");
      return;
    }
    const start = quoteTime(line.startsAt),
      end = quoteTime(line.endsAt);
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < Date.now() || end <= start) {
      setMessage("请选择有效的未来服务起止时间。");
      return;
    }
    const attempt = new AbortController();
    active.current = attempt;
    const query = new URLSearchParams({
      resource: "options",
      expectedActorID: String(context.actorID),
      caseID: String(context.caseID),
      expectedCaseRevision: String(context.caseRevision),
      productKey: line.productKey,
      actionCode: line.actionCode,
      unit: line.unit,
      currency,
      city: "shanghai",
      language: line.language,
      startsAt: new Date(start).toISOString(),
      endsAt: new Date(end).toISOString(),
    });
    update({ query: query.toString() });
    const applyDirectory = beginDirectoryRead(query.toString());
    setMessage("正在核验目录…");
    try {
      const r = await fetch("/api/business/quotes-v3?" + query, {
        signal: attempt.signal,
        cache: "no-store",
        redirect: "error",
        headers: { "X-Quote-Team": String(context.teamID), "X-Quote-Parties": "1" },
      });
      if (attempt.signal.aborted) return;
      if ([401, 403, 404, 409].includes(r.status)) return scopeChanged(r.status);
      if (!r.ok) throw Error();
      const result: Options = await r.json();
      if (attempt.signal.aborted) return;
      const candidates = result.capabilities.filter(
        (c) =>
          line.fulfillment === "professional-coordination" ||
          c.subject.kind === (line.fulfillment === "direct" ? "staff" : "provider"),
      );
      applyDirectory(
        result.parties ?? null,
        result.capabilities.map(executionChoice),
        result.price?.id ?? null,
      );
      if (!result.price || result.price.baseMinor === null || !candidates.length) {
        setMessage("此服务窗口没有可选价格或执行方。");
        return;
      }
      setOptions({ ...result, capabilities: candidates });
      setMessage("");
    } catch {
      if (!attempt.signal.aborted)
        setMessage("目录核验未完成，请核对服务单版本和服务窗口后重新查询。");
    }
  }
  const price = options?.price?.id === line.checked?.priceID ? options?.price : null;
  const checked = new Map(line.checked?.choices.map((c) => [c.key, c]));
  const candidates =
    options?.capabilities.filter((c) => {
      const choice = executionChoice(c);
      return sameChoice(checked.get(choice.key), choice);
    }) ?? [];
  const execution = line.agreement?.roles.execution;
  const selected = candidates.find(
    (c) => String(c.id) === capability && executionChoice(c).key === execution?.key,
  );
  const amounts =
    price &&
    line.pricing &&
    priceForPreview(price.priceMode, price.baseMinor, line.pricing, line.quantity);
  const basis =
    context.finance && amounts && line.agreement && price
      ? paymentBasis(line.key, price.currency, amounts.total, line.agreement)
      : undefined;
  useImperativeHandle(selectionRef, () => () => {
    if (!price || !selected?.catalogReference || !directory) return;
    const entry = costs?.rows[line.key];
    let costVersionID: number | undefined;
    if (entry?.chosen) {
      const { scope } = costContext(line, context.teamID, selected.id, selected.catalogReference);
      if (entry.scope !== scope || entry.message || !entry.option)
        throw Error("请重新核验已选成本版本。");
      costVersionID = entry.option.id;
    }
    return {
      price,
      capabilityID: selected.id,
      catalogReference: selected.catalogReference,
      costVersionID,
    };
  });
  function choose(id: string) {
    const member = candidates.find((c) => String(c.id) === id);
    const choice = member && executionChoice(member);
    const agreement = line.agreement ?? emptyAgreement();
    if (!sameChoice(choice, execution)) {
      update({
        agreement: {
          ...agreement,
          roles: { ...agreement.roles, execution: choice && { ...blankRole, ...choice } },
        },
      });
    }
    setCapability(id);
  }
  return (
    <>
      <label>
        费用名称
        <input id={`copy-fee-${line.key}`} required {...field("label")} />
      </label>
      <label>
        数量
        <input required type="number" min="1" max="10000" {...field("quantity")} />
      </label>
      <CopyCatalogFields
        line={line}
        change={(fields) => {
          invalidate();
          update({ ...fields, ...clearedCatalog });
        }}
      />
      {(["startsAt", "endsAt"] as const).map((k, i) => (
        <label key={k}>
          {i ? "服务结束" : "服务开始"}（北京时间）
          <input required type="datetime-local" step=".001" {...field(k)} />
        </label>
      ))}
      <button type="button" onClick={lookup}>
        查询可用价格与执行方
      </button>
      <p role="status">
        {options?.price && !price ? "原目录价格已变化，请重新查询并选择。" : message}
      </p>
      {price && options && (
        <fieldset>
          <legend>本次可选目录引用</legend>
          <label>
            目录价格
            <select
              required
              value={line.pricing?.priceID ?? ""}
              onChange={(e) =>
                update({
                  pricing: e.target.value === String(price.id) ? newPricing(price.id) : undefined,
                })
              }
            >
              <option value="">请选择</option>
              <option value={price.id}>
                第 {price.version} 版 · {price.priceMode === "from" ? "起价" : "固定价"}{" "}
                {(price.baseMinor! / 100).toFixed(2)} {currency}
              </option>
            </select>
          </label>
          <p>
            {price.taxNote} {price.priceConditions}
          </p>
          <label>
            执行方
            <select required value={selected?.id ?? ""} onChange={(e) => choose(e.target.value)}>
              <option value="">请选择</option>
              {candidates.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.subject.kind === "staff" ? "员工" : "服务商"} · {c.subject.name} · 能力 #{c.id}
                </option>
              ))}
            </select>
          </label>
          {line.pricing && (
            <CopyPricing
              price={price}
              draft={line.pricing}
              quantity={line.quantity}
              change={(pricing) => update({ pricing })}
            />
          )}
          {costs && selected?.reference && line.pricing && directory && (
            <CopyCost
              book={costs}
              decide={(requireSelectedCost) => update({ requireSelectedCost })}
              line={line}
              team={context.teamID}
              reference={selected.reference}
              capability={selected.id}
              scopeChanged={scopeChanged}
            />
          )}
          {directory ? (
            <CopyAgreement
              directory={directory}
              executor={selected && executionChoice(selected)}
              agreement={line.agreement}
              change={(agreement) => update({ agreement })}
            />
          ) : (
            <p>责任主体目录暂不可用，请核验后重新查询。</p>
          )}
          {context.finance &&
            (basis ? (
              line.payment && aligned(basis, line.payment) ? (
                <TermsEditor draft={line.payment} onChange={(payment) => update({ payment })} />
              ) : (
                <button type="button" onClick={() => update({ payment: makeRow(basis) })}>
                  按当前价格和主体设置付款计划
                </button>
              )
            ) : (
              <p>请先核对金额、付款方式与收款主体，再逐项设置付款计划。</p>
            ))}
        </fieldset>
      )}
    </>
  );
}
