import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import { quoteV3ContractFixture } from "../helpers/quote-v3-contract-fixture";
import { validateQuoteV3Stored } from "../../src/lib/quote-v3-contract";
import { FrozenQuote } from "../../src/components/business/quote-v3/FrozenQuote";

const q = {
  ...validateQuoteV3Stored(quoteV3ContractFixture()),
  status: "accepted" as const,
  reviewStatus: "approved" as const,
  sentAt: "2025-01-03T01:00:00.000Z",
  confirmedAt: "2025-01-03T02:00:00.000Z",
  reviewReason: "SENSITIVE_INTERNAL",
  internalCostMinor: 1234321,
};
const html = renderToStaticMarkup(<FrozenQuote quote={q} />);
for (const text of [
  "Fictional frozen quote",
  "sh-arrival-assistance",
  "arrival-coordination",
  "120.00 CNY",
  "100.00 CNY",
  "200.00 CNY",
  "Agreed fee reduction",
  "第 3 版",
  "上海",
  "英文",
  "2025-01-10 09:00",
  "Fictional tax treatment",
  "No original documents",
  "Appointment only",
  "Separate agreement",
  "Written checklist",
  "执行方",
  "承接方",
  "签约方",
  "收款方",
  "售后方",
  "华伴承诺",
  "No third-party outcome guaranteed",
  "No additional provider fee",
  "No deposit",
  "Fictional agreed terms",
  "客户已确认",
])
  assert.ok(html.includes(text), text);
assert.doesNotMatch(html, /SENSITIVE_INTERNAL|1234321|<form|<input|<button/);
const line = q.lines[0];
const thirdParty = {
  ...line,
  priceSnapshot: {
    ...line.priceSnapshot,
    priceMode: "from" as const,
    priceConditions: "按约定时间",
  },
  conditionsAcknowledgement: "已核时间",
  paymentArrangement: {
    ...line.paymentArrangement,
    kind: "hua-collects-for-third-party" as const,
    collection: {
      beneficiary: { kind: "provider" as const, name: "虚构受益方", duty: "接受款项" },
      customerNote: "代收说明",
    },
  },
};
const conditional = renderToStaticMarkup(<FrozenQuote quote={{ ...q, lines: [thirdParty] }} />);
for (const text of ["起价", "按约定时间", "已核时间", "虚构受益方", "接受款项", "代收说明"])
  assert.ok(conditional.includes(text), text);
const precise = {
  ...line,
  serviceWindow: {
    ...line.serviceWindow,
    startsAt: "2025-01-10T01:00:05.000Z",
    endsAt: "2025-01-10T01:00:05.550Z",
  },
};
const short = renderToStaticMarkup(<FrozenQuote quote={{ ...q, lines: [precise] }} />);
assert.match(short, /09:00:05 至 2025-01-10 09:00:05\.550/);
console.log(
  "PASS B13a frozen price, six responsibilities, collection, terms and conditional price rendering",
);
