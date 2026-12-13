import type { PriceOption } from "../../../lib/catalog-version-options";
import { money, newPricing, priceForPreview, type Pricing } from "./copy-pricing";

type Props = {
  price: PriceOption;
  draft: Pricing;
  quantity: string;
  change: (p: Pricing) => void;
};

export function CopyPricing({ price, draft, quantity, change }: Props) {
  const from = price.priceMode === "from";
  const adjusting = from || draft.adjusted;
  const amounts = priceForPreview(price.priceMode, price.baseMinor, draft, quantity);
  function note(label: string, key: "reason" | "note" | "conditions", required: boolean) {
    return (
      <label>
        {label}
        <textarea
          maxLength={2000}
          required={required}
          value={draft[key]}
          onChange={(e) => change({ ...draft, [key]: e.target.value })}
        />
      </label>
    );
  }
  return (
    <fieldset>
      <legend>本行成交价格</legend>
      {!from && (
        <label>
          调整目录单价
          <input
            type="checkbox"
            checked={draft.adjusted}
            onChange={(e) =>
              change({
                ...newPricing(price.id),
                conditions: draft.conditions,
                adjusted: e.target.checked,
              })
            }
          />
        </label>
      )}
      {adjusting && (
        <>
          <label>
            成交单价
            <input
              required
              inputMode="decimal"
              maxLength={10}
              value={draft.amount}
              onChange={(e) => change({ ...draft, amount: e.target.value })}
            />
          </label>
          {note("内部调价原因", "reason", true)}
          {note("对客调价说明", "note", true)}
        </>
      )}
      {note("本次价格条件说明", "conditions", from)}
      <section aria-label="本行对客价格预览">
        <h3>本行对客价格预览</h3>
        <p>
          目录{from ? "起价" : "单价"}：{money(price.baseMinor!, price.currency)}
        </p>
        {price.priceConditions && <p>目录价格条件：{price.priceConditions}</p>}
        <p>税费说明：{price.taxNote}</p>
        {amounts ? (
          <p>
            成交单价：{money(amounts.unit, price.currency)} · 小计：
            {money(amounts.total, price.currency)}
          </p>
        ) : (
          <p>成交价待核对，请补全金额、数量和所需说明。</p>
        )}
        {adjusting && draft.note && <p>调价说明：{draft.note}</p>}
        {draft.conditions && <p>本次价格条件：{draft.conditions}</p>}
      </section>
    </fieldset>
  );
}
