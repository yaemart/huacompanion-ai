import { useEffect, useRef, useState } from "react";
import { lineTotal, money } from "./copy-pricing";
import type { CopyLine } from "./copy-draft";
import type { quoteCatalogCostOptions } from "../../../server/business/quote-v3-cost";

type Option = Awaited<ReturnType<typeof quoteCatalogCostOptions>>["costs"][number];
type Entry = { scope: string; seq: number; option?: Option; chosen: boolean; message: string };
export function useCopyCosts() {
  const [rows, setRows] = useState<Record<string, Entry>>({});
  const sequence = useRef(0);
  return { rows, setRows, sequence };
}
export type CostBook = ReturnType<typeof useCopyCosts>;

type Props = {
  book: CostBook;
  decide: (chosen: boolean) => void;
  line: CopyLine;
  team: number;
  reference: string;
  capability: number;
  scopeChanged: (status: number) => void;
};

export function costContext(line: CopyLine, team: number, capability: number, reference: string) {
  const query = new URLSearchParams(line.query);
  query.set("resource", "cost-options");
  query.set("fulfillment", line.fulfillment);
  query.set("capabilityID", String(capability));
  const scope = JSON.stringify([team, reference, query.toString()]);
  return { query, scope };
}
export function CopyCost({ book, line, team, reference, capability, scopeChanged, decide }: Props) {
  const { setRows } = book;
  const key = line.key;
  const { query, scope } = costContext(line, team, capability, reference);
  const currency = query.get("currency")!;
  const row = book.rows[key]?.scope === scope ? book.rows[key] : undefined;
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(
    () => () => {
      active.current?.abort();
      setRows((current) => {
        if (current[key]?.scope !== scope) return current;
        return Object.fromEntries(Object.entries(current).filter(([id]) => id !== key));
      });
    },
    [key, scope, setRows],
  );
  async function lookup() {
    active.current?.abort();
    const attempt = new AbortController();
    active.current = attempt;
    const seq = ++book.sequence.current;
    setRows((current) => ({
      ...current,
      [key]: { chosen: false, ...row, scope, seq, message: "正在核验成本…" },
    }));
    function settle(option: Option | null | undefined, message: string) {
      if (attempt.signal.aborted) return;
      setRows((current) =>
        Object.fromEntries(
          Object.entries(current).map(([id, entry]) => {
            if (entry.scope !== scope || entry.seq > seq) return [id, entry];
            if (option === null) return [id, { ...entry, seq, message }];
            const chosen =
              entry.chosen &&
              !!option &&
              entry.option?.id === option.id &&
              entry.option.version === option.version &&
              entry.option.unitCostMinor === option.unitCostMinor;
            return [id, { scope, seq, chosen, option, message }];
          }),
        ),
      );
    }
    try {
      const response = await fetch("/api/business/quotes-v3?" + query, {
        cache: "no-store",
        redirect: "error",
        signal: attempt.signal,
        headers: { "X-Quote-Team": String(team), "X-Quote-Reference": reference },
      });
      if (attempt.signal.aborted) return;
      if ([401, 403, 404, 409].includes(response.status)) return scopeChanged(response.status);
      if (!response.ok) throw Error();
      const { costs }: Awaited<ReturnType<typeof quoteCatalogCostOptions>> = await response.json();
      const option = costs[0];
      if (!Array.isArray(costs) || costs.length > 1) throw Error();
      if (option) {
        const validIDs = [option.id, option.version].every((n) => Number.isSafeInteger(n) && n > 0);
        if (!validIDs || lineTotal(option.unitCostMinor, "1") === null) throw Error();
      }
      settle(option, option ? "" : "此执行场景没有可用成本版本。");
    } catch {
      settle(null, "成本核验未完成，请重新查询。");
    }
  }
  const option = row?.message ? undefined : row?.option;
  const total = row?.chosen && option ? lineTotal(option.unitCostMinor, line.quantity) : null;
  function choose(chosen: boolean) {
    decide(chosen);
    if (row)
      setRows((current) =>
        current[key] === row ? { ...current, [key]: { ...row, chosen } } : current,
      );
  }
  return (
    <fieldset aria-label="主管预计成本">
      <legend>主管预计成本</legend>
      <button type="button" onClick={lookup}>
        核验可用成本版本
      </button>
      {row?.message && <p role="status">{row.message}</p>}
      {line.requireSelectedCost && (!row?.chosen || row.message) && (
        <button type="button" onClick={() => choose(false)}>
          改为成本未知
        </button>
      )}
      {row && option && (
        <label>
          成本版本
          <select
            value={row.chosen ? option.id : ""}
            onChange={(e) => choose(e.target.value === String(option.id))}
          >
            <option value="">
              {line.requireSelectedCost && !row.chosen ? "请重新选择成本版本" : "成本未知／待核对"}
            </option>
            <option value={option.id}>
              第 {option.version} 版 · 单位预计成本 {money(option.unitCostMinor!, currency)}
            </option>
          </select>
        </label>
      )}
      <p>{total === null ? "预计成本待核对" : "本行预计成本：" + money(total, currency)}</p>
    </fieldset>
  );
}
