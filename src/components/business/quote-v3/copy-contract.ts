import { paymentBasis, checkedDraft, type Basis } from "../../finance/draft.ts";
import { parseQuoteV3Create } from "../../../lib/quote-v3-input.ts";
import { quoteV3RoleKeys } from "../../../lib/quote-v3-types.ts";
import { quoteTime } from "../../../lib/quote-time.ts";
import type { PriceOption } from "../../../lib/catalog-version-options.ts";
import { refreshedAgreement, type Agreement, type Role } from "./copy-agreement.ts";
import type { CopyDraft, CopyLine } from "./copy-draft.ts";
import { priceForPreview } from "./copy-pricing.ts";

export type CopySelection = {
  price: Pick<PriceOption, "id" | "priceMode" | "baseMinor" | "currency">;
  capabilityID: number;
  catalogReference: string;
  costVersionID?: number;
};
type Binding = {
  actorID: number;
  caseID: number;
  caseRevision: number;
  manager: boolean;
  finance?: { version: number };
};
function party(a: Agreement, role: Role) {
  const row = a.roles[role];
  if (!row) throw Error("请补全六方责任、收款方及代收受益方。");
  const [kind, id] = row.key.split("/").at(-1)!.split(":");
  return {
    kind,
    basisRef: row.basis,
    duty: row.duty,
    ...(kind === "manual" && { name: row.manual }),
    ...(id && { id: Number(id) }),
    ...(role === "huaCommitment" && { limitations: a.limits }),
  };
}
const iso = (value: string) => new Date(quoteTime(value)).toISOString();
export function prepareCopyContract(
  draft: CopyDraft,
  scope: Binding,
  read: (line: CopyLine) => CopySelection | undefined,
  operationKey: string,
  now = new Date().toISOString(),
) {
  const { source, expiresAt, termsNote, lines: fees, read: catalog, ...header } = draft;
  const bases: Basis[] = [];
  let total = 0;
  const lines = fees.map((line, index) => {
    const choice = read(line);
    const a = line.agreement;
    const directory = catalog?.directory;
    const pricing = line.pricing;
    const execution = a?.roles.execution;
    if (
      !directory ||
      !a ||
      !choice ||
      !execution ||
      !pricing ||
      !line.checked ||
      refreshedAgreement(a, directory, line.checked.choices) !== a ||
      choice.price.id !== pricing.priceID ||
      line.checked.priceID !== pricing.priceID ||
      choice.price.currency !== header.currency ||
      execution.reference !== choice.catalogReference ||
      execution.key.split("/")[0] !== "cap:" + choice.capabilityID ||
      (!scope.manager && choice.costVersionID !== undefined)
    )
      throw Error(`请重新核对费用 ${index + 1} 的目录价格、执行方和责任主体。`);
    if (line.requireSelectedCost && choice.costVersionID === undefined)
      throw Error(
        scope.manager
          ? "请重新核验成本并选择版本，或明确改为成本未知。"
          : "请从来源报价重新另存，或重新填写原费用行。",
      );
    const { price } = choice;
    const amounts = priceForPreview(price.priceMode, price.baseMinor, pricing, line.quantity);
    if (!amounts) throw Error(`请补全费用 ${index + 1} 的成交价格、数量和条件。`);
    if (scope.finance) {
      const basis = paymentBasis(line.key, header.currency, amounts.total, a);
      if (!basis) throw Error("请核对收款方及受益人。");
      bases.push(basis);
    }
    total += amounts.total;
    if (total > 1_000_000_000) throw Error("报价合计超过上限。");
    const collection = a.method === "hua-collects-for-third-party";
    const selectedRoles: Role[] = [...quoteV3RoleKeys];
    if (collection) selectedRoles.push("beneficiary");
    const responsibility = Object.fromEntries(
      quoteV3RoleKeys.map((role) => [role, party(a, role)]),
    );
    const names = selectedRoles.map((role) => {
      const member = a.roles[role];
      return member?.key === "manual" ? member.manual : member?.name;
    });
    return {
      clientLineKey: line.key,
      label: line.label,
      quantity: Number(line.quantity),
      productKey: line.productKey,
      actionCode: line.actionCode,
      unit: line.unit,
      priceID: price.id,
      capabilityID: choice.capabilityID,
      selection: { catalog: choice.catalogReference, names },
      serviceWindow: {
        city: "shanghai",
        language: line.language,
        startsAt: iso(line.startsAt),
        endsAt: iso(line.endsAt),
      },
      fulfillment: line.fulfillment,
      responsibility,
      paymentArrangement: {
        kind: a.method,
        thirdPartyFeeNote: a.fee,
        depositNote: a.deposit,
        collection: collection
          ? { beneficiary: party(a, "beneficiary"), reason: a.reason, customerNote: a.note }
          : null,
      },
      adjustment:
        price.priceMode === "from" || pricing.adjusted
          ? { unitMinor: amounts.unit, reason: pricing.reason, customerNote: pricing.note }
          : null,
      conditionsAcknowledgement: pricing.conditions || null,
      ...(choice.costVersionID !== undefined && { costVersionID: choice.costVersionID }),
    };
  });
  const created = parseQuoteV3Create(
    {
      protocol: "quote-v3",
      action: "quote",
      expectedActorID: scope.actorID,
      caseID: scope.caseID,
      expectedCaseRevision: scope.caseRevision,
      operationKey,
      ...(source && { source }),
      quote: {
        ...header,
        expiresAt: iso(expiresAt),
        termsSource: { kind: "manual", note: termsNote },
        lines,
      },
    },
    now,
  );
  if (!scope.finance) return created;
  try {
    return {
      ...created,
      paymentPlan: checkedDraft(
        scope.finance.version,
        bases,
        fees.map((l) => l.payment),
      ),
    };
  } catch {
    throw Error("请核对每行付款计划、收款主体、公开条款和各期合计。改价后需重新确认。");
  }
}
