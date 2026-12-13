export function newPricing(priceID: number, conditions = "", adjusted = false) {
  return { priceID, adjusted, amount: "", reason: "", note: "", conditions };
}

export const clearedCatalog = { pricing: undefined, query: undefined, checked: undefined };

export type Pricing = ReturnType<typeof newPricing>;

export function lineTotal(unit: number | null, quantity: string) {
  if (unit === null || !Number.isSafeInteger(unit) || unit < 0 || !/^[1-9]\d{0,4}$/.test(quantity))
    return null;
  const count = Number(quantity);
  const total = unit * count;
  return count <= 10000 && Number.isSafeInteger(total) && total <= 1000000000 ? total : null;
}

function agreedAmount(value: string) {
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) return null;
  const [major, fraction = ""] = value.split(".");
  const minor = Number(major) * 100 + Number(fraction.padEnd(2, "0"));
  return minor <= 100000000 ? minor : null;
}

function supplied(value: string) {
  return (
    value.length <= 2000 &&
    value.isWellFormed() &&
    !value.includes("\u0000") &&
    /[^\p{C}\p{Z}\p{M}\p{Default_Ignorable_Code_Point}\s\u2800]/u.test(value)
  );
}

export function priceForPreview(
  mode: "from" | "fixed",
  base: number | null,
  draft: Pricing,
  quantity: string,
) {
  const adjusted = draft.adjusted || mode === "from";
  if (
    (adjusted && (!supplied(draft.reason) || !supplied(draft.note))) ||
    ((mode === "from" || draft.conditions !== "") && !supplied(draft.conditions))
  )
    return null;
  const unit = adjusted ? agreedAmount(draft.amount) : base;
  const total = lineTotal(unit, quantity);
  return unit === null || total === null ? null : { unit, total };
}

export const money = (minor: number, currency: string) => (minor / 100).toFixed(2) + " " + currency;
