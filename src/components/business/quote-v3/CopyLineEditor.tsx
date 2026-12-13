import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { catalogLanguages } from "../../../lib/catalog-options";
import { quoteTime } from "../../../lib/quote-time";
import type { quoteCatalogOptions } from "../../../server/business/quote-v3-catalog";
import type { StaffFrozenContracts } from "../../../server/business/quote-v3-staff-read";
import type { CopyLine } from "./copy-draft";

type Options = Awaited<ReturnType<typeof quoteCatalogOptions>>;
type Context = Pick<StaffFrozenContracts, "actorID" | "caseID" | "caseRevision" | "teamID">;
export function CopyLineEditor({
  line,
  update,
  context,
  currency,
  denied,
}: {
  line: CopyLine;
  update: (line: CopyLine) => void;
  context: Context;
  currency: string;
  denied: (status: number) => void;
}) {
  const [options, setOptions] = useState<Options>();
  const [message, setMessage] = useState("");
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => active.current?.abort(), []);
  const invalidate = () => {
    active.current?.abort();
    setOptions(undefined);
    setMessage("");
  };
  function field(key: "label" | "quantity" | "startsAt" | "endsAt") {
    return {
      value: line[key],
      onChange(event: ChangeEvent<HTMLInputElement>) {
        if (key === "startsAt" || key === "endsAt") invalidate();
        update({ ...line, [key]: event.target.value });
      },
    };
  }
  async function lookup() {
    invalidate();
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
    setMessage("正在核验目录…");
    try {
      const r = await fetch("/api/business/quotes-v3?" + query, {
        signal: attempt.signal,
        cache: "no-store",
        redirect: "error",
        headers: { "X-Quote-Team": String(context.teamID) },
      });
      if (attempt.signal.aborted) return;
      if ([401, 403, 404].includes(r.status)) return denied(r.status);
      if (!r.ok) throw Error();
      const result: Options = await r.json();
      if (attempt.signal.aborted) return;
      const candidates = result.capabilities.filter(
        (c) =>
          line.fulfillment === "professional-coordination" ||
          c.subject.kind === (line.fulfillment === "direct" ? "staff" : "provider"),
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
  const price = options?.price;
  return (
    <>
      <label>
        费用名称
        <input required {...field("label")} />
      </label>
      <label>
        数量
        <input required type="number" min="1" max="10000" {...field("quantity")} />
      </label>
      <p>
        上海 · {line.productKey} ／ {line.actionCode} ·{" "}
        {line.unit === "per-hour" ? "按小时" : "按项"} ·{" "}
        {catalogLanguages.find((l) => l.code === line.language)?.zh}
      </p>
      {(["startsAt", "endsAt"] as const).map((k, i) => (
        <label key={k}>
          {i ? "服务结束" : "服务开始"}（北京时间）
          <input required type="datetime-local" step=".001" {...field(k)} />
        </label>
      ))}
      <button type="button" onClick={lookup}>
        查询可用价格与执行方
      </button>
      <p role="status">{message}</p>
      {price && options && (
        <fieldset>
          <legend>本次可选目录引用</legend>
          <label>
            目录价格
            <select required defaultValue="">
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
            <select required defaultValue="">
              <option value="">请选择</option>
              {options.capabilities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.subject.name} · 能力 #{c.id}
                </option>
              ))}
            </select>
          </label>
        </fieldset>
      )}
    </>
  );
}
