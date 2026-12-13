import { catalogLanguages } from "../../../lib/catalog-options";
import { serviceProductMap, type ProductKey } from "../../../lib/catalog-pricing-options";
import type { CopyLine } from "./copy-draft";

const productLabels = {
  "sh-arrival-assistance": "落地协助",
  "sh-driving-assistance": "驾驶资格办理协助",
  "sh-car-rental-coordination": "租车协调",
} satisfies Record<ProductKey, string>;
const actionLabels = {
  "arrival-checklist": "行前清单核对",
  "arrival-coordination": "到达安排沟通",
  "life-orientation": "生活指引",
  "driving-screening": "流程初筛",
  "driving-materials": "材料核对",
  "driving-translation": "材料翻译",
  "driving-booking": "预约办理",
  "driving-accompaniment": "陪同沟通",
  "rental-needs": "租车需求沟通",
  "rental-terms": "租赁条款说明",
  "rental-handover": "取还车沟通",
} satisfies Record<(typeof serviceProductMap)[ProductKey]["actions"][number], string>;

export function select<T extends string>(
  label: string,
  value: string,
  choices: readonly T[],
  describe: (code: T) => string,
  choose: (code: T | "") => void,
) {
  return (
    <label>
      {label}
      <select
        required
        disabled={!choices.length}
        value={value}
        onChange={(event) => choose(choices.find((v) => v === event.target.value) ?? "")}
      >
        <option value="">请选择</option>
        {choices.map((code) => (
          <option value={code} key={code}>
            {describe(code)}
          </option>
        ))}
      </select>
    </label>
  );
}

export function CopyCatalogFields({
  line,
  change,
}: {
  line: CopyLine;
  change: (fields: Partial<CopyLine>) => void;
}) {
  const actions = line.productKey ? serviceProductMap[line.productKey].actions : [];
  return (
    <fieldset>
      <legend>上海服务目录</legend>
      {select(
        "目录产品",
        line.productKey,
        Object.keys(productLabels) as ProductKey[],
        (p) => productLabels[p],
        (productKey) => change({ productKey, actionCode: "" }),
      )}
      {select(
        "服务动作",
        line.actionCode,
        actions,
        (a) => actionLabels[a],
        (actionCode) => change({ actionCode }),
      )}
      {select(
        "计费单位",
        line.unit,
        ["per-action", "per-hour"] as const,
        (u) => (u === "per-hour" ? "按小时" : "按项"),
        (unit) => change({ unit }),
      )}
      {select(
        "服务语言",
        line.language,
        catalogLanguages.map((l) => l.code),
        (code) => catalogLanguages.find((l) => l.code === code)!.zh,
        (language) => change({ language }),
      )}
      {select(
        "执行方式",
        line.fulfillment,
        ["direct", "supplier", "professional-coordination"] as const,
        (f) =>
          ({ direct: "直接执行", supplier: "服务商执行", "professional-coordination": "专业协调" })[
            f
          ],
        (fulfillment) => change({ fulfillment }),
      )}
    </fieldset>
  );
}
