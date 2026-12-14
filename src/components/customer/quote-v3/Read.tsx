import CustomerQuoteConfirm, { type CustomerQuoteOffer } from "./Confirm";
import { quoteAmounts, quoteCurrencies } from "../../../lib/business";
import { catalogLanguages } from "../../../lib/catalog-options";
import { serviceProductMap } from "../../../lib/catalog-pricing-options";
import type { Locale } from "../../../lib/locales";
import { catalogInstant } from "../../../lib/quote-time";
import { staffDateTime } from "../../../lib/staff-display";
import type { PublicParty, QuoteV3Public } from "../../../lib/quote-v3-types";
import type { AccessQuoteView } from "../../../server/customer/business-projection";

const roles = {
  execution: ["Service provider", "执行方"],
  undertaking: ["Service organiser", "承接方"],
  contracting: ["Contracting party", "签约方"],
  payee: ["Payee", "收款方"],
  aftercare: ["Aftercare", "售后方"],
  huaCommitment: ["Hua Companion’s commitments", "华伴承诺"],
} as const;
const scopes = {
  included: ["Included in this fee", "本项包含"],
  excluded: ["Excluded from this fee", "本项不含"],
  materialsPolicyRef: ["Materials policy", "材料政策"],
  responseWindow: ["Response window", "响应时间"],
  overage: ["Beyond the agreed scope", "超出范围"],
  deliverables: ["Deliverables", "交付物"],
} as const;
const kinds = {
  company: ["Company", "公司"],
  provider: ["Service provider", "服务商"],
  staff: ["Staff member", "员工"],
  manual: ["Named party", "指定主体"],
} as const;
const fulfillment = {
  direct: ["Direct service", "直接执行"],
  supplier: ["Supplier service", "服务商执行"],
  "professional-coordination": ["Professional coordination", "专业协调"],
} as const;
const payments = {
  "pay-hua": ["Pay Hua Companion", "支付给华伴"],
  "pay-third-party": ["Pay the third party", "支付给第三方"],
  "hua-collects-for-third-party": ["Hua Companion collects for a third party", "华伴代第三方收款"],
} as const;
const statuses = {
  sent: ["Sent", "已发出"],
  accepted: ["Confirmed", "已确认"],
  superseded: ["Superseded", "已被新版替代"],
  withdrawn: ["Withdrawn", "已撤回"],
} as const;

function requireValue(condition: unknown): asserts condition {
  if (!condition) throw Error("Incomplete customer quote");
}
function requiredText(value: string) {
  requireValue(typeof value === "string" && value.trim());
  return value;
}
function instant(value: string) {
  const utc = catalogInstant(value);
  const fraction = utc.slice(-5, -1);
  return staffDateTime(utc, true) + (fraction === ".000" ? "" : fraction) + " (UTC+08:00)";
}
type Published = QuoteV3Public & {
  status: keyof typeof statuses;
  sentAt: string;
  confirmedAt: string | null;
  updatedAt: string;
};
// The native customer read verifies the frozen fingerprint before projecting these public fields.
function published(q: AccessQuoteView, caseID: number): q is AccessQuoteView & Published {
  return (
    q.lineFormat === 3 &&
    q.contractSchema === 3 &&
    q.serviceCase === caseID &&
    Number.isSafeInteger(caseID) &&
    caseID > 0 &&
    Number.isSafeInteger(q.id) &&
    Number(q.id) > 0 &&
    Number.isSafeInteger(q.revision) &&
    Number(q.revision) > 0 &&
    typeof q.status === "string" &&
    Object.hasOwn(statuses, q.status) &&
    typeof q.contractFingerprint === "string" &&
    /^[a-f0-9]{64}$/.test(q.contractFingerprint)
  );
}

export default function CustomerQuoteRead({
  quote,
  locale,
  caseID,
  offer,
}: {
  quote: AccessQuoteView;
  locale: Locale;
  caseID: number;
  offer?: CustomerQuoteOffer;
}) {
  const zh = locale === "zh";
  const t = (en: string, cn: string) => (zh ? cn : en);
  const label = (pair: readonly [string, string]) => requiredText(pair[zh ? 1 : 0]);
  const lang = zh ? "zh" : "en";
  try {
    requireValue(published(quote, caseID));
    const q: Published = quote;
    requireValue(
      quoteCurrencies.some((c) => c === q.currency) &&
        quoteAmounts(q.lines).totalMinor === q.totalMinor,
    );
    requireValue(
      q.lines.every((line) => typeof line.lineId === "string" && line.lineId.length > 0) &&
        new Set(q.lines.map((line) => line.lineId)).size === q.lines.length,
    );
    requireValue(q.status !== "accepted" || q.confirmedAt);
    requireValue(q.status !== "sent" || q.confirmedAt === null);
    catalogInstant(q.updatedAt);
    const money = (minor: number) => {
      requireValue(Number.isSafeInteger(minor) && minor >= 0);
      return (minor / 100).toFixed(2) + " " + q.currency;
    };
    const source = q.termsSource;
    requireValue(source.kind === "manual" || source.kind === "template");
    const termsSource =
      source.kind === "manual"
        ? requiredText(source.note)
        : requiredText(source.templateKey) + " · " + instant(source.sourceUpdatedAt);
    const party = (p: PublicParty) => (
      <>
        {requiredText(p.name)} ({label(kinds[p.kind])}) · {requiredText(p.duty)}
      </>
    );
    return (
      <article
        id={`customer-quote-${q.id}`}
        lang={lang}
        dir="ltr"
        tabIndex={-1}
        style={{ overflowWrap: "anywhere", whiteSpace: "pre-wrap" }}
      >
        <h3>
          {requiredText(q.title)} · {t("Version", "版本")} {q.revision} ·{" "}
          {label(statuses[q.status])}
        </h3>
        {locale !== "en" && !zh && (
          <p>Quote labels are shown in English. Contract wording is shown as issued.</p>
        )}
        <p>
          {t("Scope", "范围")} · {requiredText(q.scope)}
        </p>
        <p>
          {t("Included", "包含")} · {requiredText(q.included)}
        </p>
        <p>
          {t("Excluded", "不包含")} · {requiredText(q.excluded)}
        </p>
        <p>
          <strong>
            {t("Total", "总额")} · {money(q.totalMinor)}
          </strong>
        </p>
        <p>
          {t("Expires", "有效期至")} · {instant(q.expiresAt)}
        </p>
        <p>
          {t("Sent", "发出时间")} · {instant(q.sentAt)}
        </p>
        {q.confirmedAt !== null && (
          <p>
            {t("Confirmed on", "确认时间")} · {instant(q.confirmedAt)}
          </p>
        )}
        {q.lines.map((line) => {
          const price = line.priceSnapshot,
            window = line.serviceWindow,
            payment = line.paymentArrangement;
          const language = catalogLanguages.find((x) => x.code === window.language);
          requireValue(
            language &&
              window.city === "shanghai" &&
              Object.hasOwn(serviceProductMap, line.productKey) &&
              serviceProductMap[line.productKey].actions.some((a) => a === line.actionCode),
          );
          const start = catalogInstant(window.startsAt);
          const end = catalogInstant(window.endsAt);
          requireValue(
            catalogInstant(price.validFrom) <= start &&
              start < end &&
              end < catalogInstant(price.validUntil),
          );
          requireValue(
            (payment.kind === "pay-third-party") ===
              (line.responsibilitySnapshot.payee.kind === "provider"),
          );
          requireValue(
            price.currency === q.currency &&
              price.unitMinor === line.unitMinor &&
              price.unit === line.unit &&
              (line.unit === "per-hour" || line.unit === "per-action") &&
              Number.isSafeInteger(price.version) &&
              price.version > 0,
          );
          requireValue(
            price.priceMode === "fixed" ||
              (price.priceMode === "from" &&
                requiredText(price.priceConditions!) &&
                requiredText(line.conditionsAcknowledgement!)),
          );
          requireValue(
            line.adjustment === null
              ? price.baseMinor === line.unitMinor
              : line.adjustment.baseMinor === price.baseMinor &&
                  line.adjustment.unitMinor === line.unitMinor,
          );
          requireValue(
            payment.kind === "hua-collects-for-third-party"
              ? payment.collection?.beneficiary.kind === "provider"
              : payment.collection === null,
          );
          return (
            <details key={line.lineId}>
              <summary>
                {requiredText(line.label)} · {line.quantity} × {money(line.unitMinor)} ={" "}
                {money(line.quantity * line.unitMinor)}
              </summary>
              <p>
                {t("Product / action", "产品／动作")} · {line.productKey} / {line.actionCode}
              </p>
              <p>
                {label(fulfillment[line.fulfillment])} · {t("Shanghai", "上海")} · {language[lang]}
              </p>
              <p>
                {t("Service window", "服务时间")} · {instant(window.startsAt)} –{" "}
                {instant(window.endsAt)}
              </p>
              <p>
                {t("Source price version", "来源价格版本")} {price.version} ·{" "}
                {price.priceMode === "from"
                  ? t("Starting price", "起价")
                  : t("Fixed price", "固定价")}{" "}
                · {money(price.baseMinor)}
              </p>
              <p>
                {t("Agreed unit price", "约定单价")} · {money(line.unitMinor)} /{" "}
                {line.unit === "per-hour" ? t("hour", "小时") : t("action", "项")}
              </p>
              <p>
                {t("Price validity", "价格适用期")} · {instant(price.validFrom)} –{" "}
                {instant(price.validUntil)}
              </p>
              {price.priceConditions !== null && (
                <p>
                  {t("Price conditions", "价格条件")} · {requiredText(price.priceConditions)}
                </p>
              )}
              {line.conditionsAcknowledgement !== null && (
                <p>
                  {t("Conditions reviewed", "条件核对说明")} ·{" "}
                  {requiredText(line.conditionsAcknowledgement)}
                </p>
              )}
              {line.adjustment !== null && (
                <p>
                  {t("Price adjustment", "调价说明")} · {requiredText(line.adjustment.customerNote)}
                </p>
              )}
              <p>
                {t("Tax treatment", "税费说明")} · {requiredText(price.taxNote)}
              </p>
              <dl>
                {(Object.keys(scopes) as (keyof typeof scopes)[]).map((k) => (
                  <div key={k}>
                    <dt>{label(scopes[k])}</dt>
                    <dd>{requiredText(price.scopeSnapshot[k])}</dd>
                  </div>
                ))}
              </dl>
              <h4>{t("Responsibilities", "责任分工")}</h4>
              <dl>
                {(Object.keys(roles) as (keyof typeof roles)[]).map((k) => (
                  <div key={k}>
                    <dt>{label(roles[k])}</dt>
                    <dd>{party(line.responsibilitySnapshot[k])}</dd>
                  </div>
                ))}
              </dl>
              <p>
                {t("Limits of Hua Companion’s commitments", "华伴承诺边界")} ·{" "}
                {requiredText(line.responsibilitySnapshot.huaCommitment.limitations)}
              </p>
              <h4>{t("Payment arrangements", "收款约定")}</h4>
              <p>{label(payments[payment.kind])}</p>
              {payment.collection !== null && (
                <>
                  <p>
                    {t("Beneficiary", "代收受益方")} · {party(payment.collection.beneficiary)}
                  </p>
                  <p>
                    {t("Collection disclosure", "代收说明")} ·{" "}
                    {requiredText(payment.collection.customerNote)}
                  </p>
                </>
              )}
              <p>
                {t("Third-party fees", "第三方费用")} · {requiredText(payment.thirdPartyFeeNote)}
              </p>
              <p>
                {t("Deposit", "押金")} · {requiredText(payment.depositNote)}
              </p>
            </details>
          );
        })}
        <h4>{t("Changes and cancellation", "变更与取消条款")}</h4>
        <p>{requiredText(q.terms)}</p>
        <p>
          {t("Terms source", "条款来源")} · {termsSource}
        </p>
        {q.status === "sent" && <CustomerQuoteConfirm quote={q} offer={offer} zh={zh} />}
      </article>
    );
  } catch {
    return (
      <p role="alert" lang={lang}>
        {t(
          "The complete quote is unavailable. Please contact our team.",
          "暂时无法核实完整报价，请联系工作人员。",
        )}
      </p>
    );
  }
}
