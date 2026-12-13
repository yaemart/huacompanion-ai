import { useEffect, useRef, useState } from "react";
import { lineTotal, money } from "./copy-pricing";
import type { CopyLine } from "./copy-draft";
import type { PriceOption } from "../../../lib/catalog-version-options";
import type { quoteCatalogOptions } from "../../../server/business/quote-v3-catalog";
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
  line: CopyLine;
  team: number;
  price: PriceOption;
  capability: Awaited<ReturnType<typeof quoteCatalogOptions>>["capabilities"][number];
  scopeChanged: (status: number) => void;
};

export function CopyCost({ book, line, team, price, capability, scopeChanged }: Props) {
  const { setRows } = book;
  const key = line.key;
  const { kind, id, name } = capability.subject;
  const subject = `${kind}:${id}:${encodeURIComponent(name)}`;
  const query = new URLSearchParams(line.query);
  query.set("resource", "cost-options");
  query.set("fulfillment", line.fulfillment);
  query.set("capabilityID", String(capability.id));
  const scope = JSON.stringify([team, price.id, subject, query.toString()]);
  const row = book.rows[key]?.scope === scope ? book.rows[key] : undefined;
  const active = useRef<AbortController | undefined>(undefined);
  useEffect(
    () => () => {
      active.current?.abort();
      setRows((current) => {
        if (current[key]?.scope !== scope) return current;
        const next = { ...current };
        delete next[key];
        return next;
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
      [key]: { scope, seq, chosen: false, message: "正在核验成本…" },
    }));
    function settle(option: Option | undefined, message: string) {
      if (attempt.signal.aborted) return;
      setRows((current) =>
        Object.fromEntries(
          Object.entries(current).map(([id, entry]) => {
            if (entry.scope !== scope || entry.seq > seq) return [id, entry];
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
        headers: {
          "X-Quote-Team": String(team),
          "X-Quote-Price": String(price.id),
          "X-Quote-Subject": subject,
        },
      });
      if (attempt.signal.aborted) return;
      if ([401, 403, 404, 409].includes(response.status)) return scopeChanged(response.status);
      if (!response.ok) throw Error();
      const { costs }: Awaited<ReturnType<typeof quoteCatalogCostOptions>> = await response.json();
      const option = costs[0];
      if (
        costs.length > 1 ||
        (option &&
          (!Number.isSafeInteger(option.id) ||
            option.id < 1 ||
            !Number.isSafeInteger(option.version) ||
            option.version < 1 ||
            lineTotal(option.unitCostMinor, "1") === null))
      )
        throw Error();
      settle(option, option ? "" : "此执行场景没有可用成本版本。");
    } catch {
      settle(undefined, "成本核验未完成，请重新查询。");
    }
  }
  const option = row?.option;
  const total = row?.chosen && option ? lineTotal(option.unitCostMinor, line.quantity) : null;
  return (
    <fieldset aria-label="主管预计成本">
      <legend>主管预计成本</legend>
      <button type="button" onClick={lookup}>
        核验可用成本版本
      </button>
      {row?.message && <p role="status">{row.message}</p>}
      {option && (
        <label>
          成本版本
          <select
            value={row.chosen ? option.id : ""}
            onChange={(e) => {
              const chosen = e.target.value === String(option.id);
              setRows((current) =>
                current[key] === row ? { ...current, [key]: { ...row, chosen } } : current,
              );
            }}
          >
            <option value="">成本未知／待核对</option>
            <option value={option.id}>
              第 {option.version} 版 · 单位预计成本 {money(option.unitCostMinor!, price.currency)}
            </option>
          </select>
        </label>
      )}
      <p>{total === null ? "预计成本待核对" : "本行预计成本：" + money(total, price.currency)}</p>
    </fieldset>
  );
}
