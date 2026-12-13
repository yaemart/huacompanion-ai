import { catalogLanguages } from "../../../lib/catalog-options";
import { staffDateTime, staffVersion } from "../../../lib/staff-display";
import type { frozenStaffContract } from "../../../server/business/quote-v3-projection";

const roles = {
  execution: "执行方",
  undertaking: "承接方",
  contracting: "签约方",
  payee: "收款方",
  aftercare: "售后方",
  huaCommitment: "华伴承诺",
} as const;
const scopeLabels = {
  included: "包含",
  excluded: "不包含",
  materialsPolicyRef: "材料政策依据",
  responseWindow: "响应时间",
  overage: "超出范围",
  deliverables: "交付物",
} as const;
const statuses = {
  draft: "草稿",
  sent: "待客户确认",
  accepted: "客户已确认",
  withdrawn: "已撤回",
  superseded: "已被新版替代",
};
const reviews = { pending: "待审核", approved: "已批准", rejected: "已退回" };
const fulfillment = {
  direct: "直接执行",
  supplier: "服务商执行",
  "professional-coordination": "专业协调",
};
const payments = {
  "pay-hua": "支付给华伴",
  "pay-third-party": "支付给第三方",
  "hua-collects-for-third-party": "华伴代第三方收款",
};
const partyKinds = { company: "公司", provider: "服务商", staff: "员工", manual: "指定主体" };
type Contract = ReturnType<typeof frozenStaffContract>;

function frozenTime(value: string) {
  const date = new Date(value);
  const milliseconds = date.getUTCMilliseconds();
  const time = staffDateTime(date, true);
  return milliseconds ? time + "." + String(milliseconds).padStart(3, "0") : time;
}

export function FrozenQuote({
  quote: q,
  children,
}: {
  quote: Contract;
  children?: React.ReactNode;
}) {
  const amount = (minor: number) => (minor / 100).toFixed(2) + " " + q.currency;
  return (
    <article className="support-panel frozen-quote" id={`quote-${q.id}`} tabIndex={-1}>
      <h2>{q.title}</h2>
      <p>
        {staffVersion(q.revision)} · {statuses[q.status]} ·{" "}
        {q.reviewStatus ? reviews[q.reviewStatus] : "未送审"}
      </p>
      <p>{q.scope}</p>
      <p>
        包含范围：{q.included}
        <br />
        不含项目：{q.excluded}
      </p>
      <p>
        <strong>报价合计 {amount(q.totalMinor)}</strong> · 有效至 {frozenTime(q.expiresAt)}
        （北京时间）
      </p>
      {q.sentAt && <p>发出时间：{frozenTime(q.sentAt)}（北京时间）</p>}
      {q.confirmedAt && <p>客户确认时间：{frozenTime(q.confirmedAt)}（北京时间）</p>}
      {q.lines.map((line, index) => {
        const price = line.priceSnapshot,
          pay = line.paymentArrangement,
          window = line.serviceWindow;
        return (
          <details key={line.lineId}>
            <summary>
              费用 {index + 1} · {line.label} · {amount(line.unitMinor * line.quantity)}
            </summary>
            <p>
              {fulfillment[line.fulfillment]} · 上海 ·{" "}
              {catalogLanguages.find((l) => l.code === window.language)?.zh}
            </p>
            <p>
              服务时间：{frozenTime(window.startsAt)} 至 {frozenTime(window.endsAt)}
              （北京时间）
            </p>
            <p>
              目录产品／动作：{line.productKey} ／ {line.actionCode}
            </p>
            <p>
              来源价格版本：{staffVersion(price.version)} ·{" "}
              {price.priceMode === "from" ? "起价" : "固定价"} {amount(price.baseMinor)}
              <br />
              冻结单价：{amount(line.unitMinor)} × {line.quantity}{" "}
              {line.unit === "per-hour" ? "小时" : "项"}
            </p>
            <p>
              价格适用期：{frozenTime(price.validFrom)} 至 {frozenTime(price.validUntil)}
              （北京时间）
            </p>
            {price.priceConditions && <p>价格条件：{price.priceConditions}</p>}
            {line.conditionsAcknowledgement && (
              <p>条件核对说明：{line.conditionsAcknowledgement}</p>
            )}
            {line.adjustment && <p>对客调价说明：{line.adjustment.customerNote}</p>}
            <p>税费说明：{price.taxNote}</p>
            <dl className="catalog-details">
              {(Object.keys(scopeLabels) as (keyof typeof scopeLabels)[]).map((key) => (
                <div key={key}>
                  <dt>{scopeLabels[key]}</dt>
                  <dd>{price.scopeSnapshot[key]}</dd>
                </div>
              ))}
            </dl>
            <h3>责任分工</h3>
            <dl className="catalog-details">
              {(Object.keys(roles) as (keyof typeof roles)[]).map((key) => {
                const party = line.responsibilitySnapshot[key];
                return (
                  <div key={key}>
                    <dt>{roles[key]}</dt>
                    <dd>
                      {party.name}（{partyKinds[party.kind]}） · {party.duty}
                    </dd>
                  </div>
                );
              })}
            </dl>
            <p>华伴承诺边界：{line.responsibilitySnapshot.huaCommitment.limitations}</p>
            <h3>收款约定</h3>
            <p>{payments[pay.kind]}</p>
            {pay.collection && (
              <p>
                代收受益方：{pay.collection.beneficiary.name} · {pay.collection.beneficiary.duty}
                <br />
                对客代收说明：{pay.collection.customerNote}
              </p>
            )}
            <p>
              第三方费用：{pay.thirdPartyFeeNote}
              <br />
              押金：{pay.depositNote}
            </p>
          </details>
        );
      })}
      <h3>变更与取消条款</h3>
      <p>{q.terms}</p>
      <p>
        条款来源：
        {q.termsSource.kind === "manual"
          ? q.termsSource.note
          : `模板 ${q.termsSource.templateKey} · ${frozenTime(q.termsSource.sourceUpdatedAt)}（北京时间）`}
      </p>
      {children}
    </article>
  );
}
