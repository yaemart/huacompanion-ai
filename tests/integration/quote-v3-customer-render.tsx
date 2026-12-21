import assert from "node:assert/strict";
import { renderToStaticMarkup } from "react-dom/server";
import QuoteRead from "../../src/components/customer/QuoteRead";
import { quoteV3ContractFixture } from "../helpers/quote-v3-contract-fixture";
import { locales, type Locale } from "../../src/lib/locales";
import { quoteContractFingerprintV3 } from "../../src/lib/quote-v3-contract";

const fixture = {
  ...quoteV3ContractFixture(),
  status: "sent",
  sentAt: "2025-01-02T12:00:05.100Z",
  confirmedAt: null,
  updatedAt: "2025-01-02T12:00:05.100Z",
  internalCost: "PRIVATE_COST",
  reviewReason: "PRIVATE_PROOF",
};
type Input = Parameters<typeof QuoteRead>[0]["quote"];
function render(value: unknown, locale: Locale = "en", caseID = fixture.serviceCase) {
  return renderToStaticMarkup(<QuoteRead quote={value as Input} locale={locale} caseID={caseID} />);
}
for (const locale of locales) {
  const html = render(fixture, locale);
  const english = locale !== "zh";
  for (const field of [
    fixture.title,
    fixture.scope,
    fixture.included,
    fixture.excluded,
    fixture.terms,
    fixture.termsSource.note,
    ...Object.values(fixture.lines[0].priceSnapshot.scopeSnapshot),
    fixture.lines[0].priceSnapshot.taxNote,
    fixture.lines[0].adjustment!.customerNote,
    fixture.lines[0].responsibilitySnapshot.huaCommitment.limitations,
    fixture.lines[0].paymentArrangement.depositNote,
    fixture.lines[0].paymentArrangement.thirdPartyFeeNote,
    "CNY",
    "120.00",
    "100.00",
    "200.00",
    "20:00:05.100",
    "UTC+08:00",
    ...(english
      ? [
          "Service provider",
          "Service organiser",
          "Contracting party",
          "Payee",
          "Aftercare",
          "Hua Companion’s commitments",
        ]
      : ["执行方", "承接方", "签约方", "收款方", "售后方", "华伴承诺"]),
  ])
    assert.ok(html.includes(field), locale + " " + field);
  assert.ok(
    html.includes(
      english ? "Online confirmation is unavailable for this version." : "此版本当前仅供查看。",
    ),
  );
  assert.doesNotMatch(html, /PRIVATE_COST|PRIVATE_PROOF|<form|<input|<button|role="alert"/);
  if (english && locale !== "en") assert.match(html, /lang="en"[\s\S]*shown in English/);
}
const line = fixture.lines[0];
const collection = {
  ...line,
  serviceWindow: { ...line.serviceWindow, endsAt: "2025-01-10T01:00:00.007Z" },
  priceSnapshot: { ...line.priceSnapshot, priceMode: "from", priceConditions: "Time dependent" },
  conditionsAcknowledgement: "Verified window",
  paymentArrangement: {
    ...line.paymentArrangement,
    kind: "hua-collects-for-third-party",
    collection: {
      beneficiary: { kind: "provider", name: "Agency Beta", duty: "Receives the fee" },
      customerNote: "Paid onward",
    },
  },
};
const alternative = {
  ...fixture,
  status: "superseded",
  confirmedAt: "2025-01-02T14:00:00Z",
  termsSource: {
    kind: "template",
    templateKey: "Fictional cancellation",
    sourceUpdatedAt: "2025-01-01T01:00:00Z",
  },
  lines: [collection],
};
for (const value of [
  "Superseded",
  "Starting price",
  "Time dependent",
  "Verified window",
  "Agency Beta",
  "Receives the fee",
  "Paid onward",
  "Fictional cancellation",
  "09:00:00.007",
]) {
  assert.ok(
    render({
      ...alternative,
      contractFingerprint: quoteContractFingerprintV3(alternative),
    }).includes(value),
    value,
  );
}
const longValidity = {
  ...fixture,
  lines: [
    { ...line, priceSnapshot: { ...line.priceSnapshot, validUntil: "9999-12-31T18:20:30.007Z" } },
  ],
};
const longView = render({
  ...longValidity,
  contractFingerprint: quoteContractFingerprintV3(longValidity),
});
assert.ok(
  longView.includes("10000-01-01 02:20:30.007 (UTC+08:00)"),
  "legal price validity retains all milliseconds across the Shanghai year boundary",
);
for (const broken of [
  {
    ...fixture,
    lines: [
      { ...line, serviceWindow: { ...line.serviceWindow, endsAt: line.serviceWindow.startsAt } },
    ],
  },
  {
    ...fixture,
    lines: [
      { ...line, paymentArrangement: { ...line.paymentArrangement, kind: "pay-third-party" } },
    ],
  },
  { ...fixture, lines: [line, line], totalMinor: fixture.totalMinor * 2 },
  { ...fixture, status: "draft" },
  { ...fixture, sentAt: null },
  { ...fixture, totalMinor: 1 },
  { ...fixture, contractSchema: 2 },
  { ...fixture, lines: [{ ...line, responsibilitySnapshot: {} }] },
  {
    ...fixture,
    lines: [
      { ...collection, paymentArrangement: { ...collection.paymentArrangement, collection: null } },
    ],
  },
  { ...fixture, lines: [{ ...line, priceSnapshot: { ...line.priceSnapshot, currency: "USD" } }] },
  { ...fixture, lines: [{ ...line, priceSnapshot: { ...line.priceSnapshot, scopeSnapshot: {} } }] },
]) {
  const html = render(broken);
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /Fictional frozen quote|Fictional assistance|<article/);
}
assert.match(render(fixture, "en", fixture.serviceCase + 1), /role="alert"/);
console.log(
  "PASS B14a public contract rendering, both price modes, collection, historical dates, seven locales, incomplete and wrong-case records closed",
);
const offer = {
  customerID: 41,
  serviceCase: {
    id: fixture.serviceCase,
    stage: "awaiting-confirmation" as const,
    latestQuote: fixture.id,
    capabilities: { view: true as const, confirmQuote: true },
  },
  sessionBinding: "b".repeat(64),
  control: { locked: false, submit() {} },
};
const props = {
  quote: fixture as unknown as Input,
  caseID: fixture.serviceCase,
  locale: "en" as const,
  offer,
};
const clock = Date.now;
try {
  Date.now = () => Date.parse(fixture.updatedAt);
  const eligible = renderToStaticMarkup(<QuoteRead {...props} />);
  assert.match(eligible, /class="quote-check"/);
  assert.match(eligible, /<fieldset[^>]*>[\s\S]*Version[\s\S]*200\.00 CNY/);
  assert.match(eligible, /type="checkbox"/, "a fresh native offer can be explicitly accepted");
  assert.doesNotMatch(eligible, /checked=""/);
  assert.match(eligible, /<button[^>]*disabled/);
  for (const closed of [
    { ...offer, sessionBinding: "" },
    { ...offer, control: { ...offer.control, locked: true } },
    { ...offer, serviceCase: { ...offer.serviceCase, latestQuote: fixture.id + 1 } },
    { ...offer, serviceCase: { ...offer.serviceCase, stage: "completed" as const } },
    {
      ...offer,
      serviceCase: {
        ...offer.serviceCase,
        capabilities: { view: true as const, confirmQuote: false },
      },
    },
  ]) {
    assert.doesNotMatch(
      renderToStaticMarkup(<QuoteRead {...props} offer={closed} />),
      /type="checkbox"/,
    );
  }
  Date.now = () => Date.parse(fixture.expiresAt);
  assert.doesNotMatch(renderToStaticMarkup(<QuoteRead {...props} />), /type="checkbox"/);
  assert.match(renderToStaticMarkup(<QuoteRead {...props} />), /Expired/);
} finally {
  Date.now = clock;
}
console.log(
  "PASS B14c explicit unchecked agreement, latest case, capability, binding, recovery and expiry gates",
);
