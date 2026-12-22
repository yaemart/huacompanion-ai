import assert from "node:assert/strict";
import test from "node:test";
import { publicQuote } from "../src/lib/business.ts";
import { createRequire } from "node:module";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { loadPortalModule } from "./helpers/portal-memory.ts";
const request = createRequire(import.meta.url);
const quote = (status = "sent") => ({
  id: 7,
  revision: 2,
  status,
  title: "Arrival assistance",
  scope: "Two-hour visit",
  included: "Appointment help",
  excluded: "Approval outcome",
  terms: "Refund by agreed scope",
  currency: "CNY",
  totalMinor: 12550,
  expiresAt: "2026-12-25T12:00:00Z",
  updatedAt: "2026-12-02T12:00:00Z",
  lines: [{ label: "Accompaniment", quantity: 2, unitMinor: 6275 }],
});
const render = (value: object, locale = "en") => {
  const C = loadPortalModule("src/components/customer/QuoteRead.tsx", (id) =>
    id === "./quote-v3/Read"
      ? loadPortalModule("src/components/customer/quote-v3/Read.tsx", (path) =>
          path === "./Confirm"
            ? loadPortalModule("src/components/customer/quote-v3/Confirm.tsx", (id) =>
                id === "../CustomerFunds"
                  ? { useFunds: () => null }
                  : id === "./draft"
                    ? request("../src/components/customer/quote-v3/draft.ts")
                    : request(id),
              )
            : path.startsWith("../../../lib/")
              ? request("../src/lib/" + path.split("/").pop() + ".ts")
              : request(path),
        )
      : id.includes("customer-copy")
        ? request("../src/lib/customer-copy.ts")
        : id.includes("quote-time")
          ? request("../src/lib/quote-time.ts")
          : id.includes("/business")
            ? request("../src/lib/business.ts")
            : request(id),
  ).default;
  return renderToStaticMarkup(createElement(C, { quote: value, locale }));
};
test("customer renderer refuses incomplete format3 before showing a partial fee or responsibility", () => {
  const html = render({ ...quote(), lineFormat: 3 });
  assert.match(html, /role="alert"/);
  assert.doesNotMatch(html, /Arrival assistance|125.50|62.75|<article/);
});
test("legacy quote shows public scope, terms, version and minor-unit amounts read-only", () => {
  const html = render(quote());
  for (const text of [
    "Arrival assistance",
    "Two-hour visit",
    "Appointment help",
    "Approval outcome",
    "Refund by agreed scope",
    "125.50",
    "62.75",
    "Version",
    "UTC+08:00",
  ])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /<(button|input|form)\b/);
});
test("format2 quote shows distinct delivery, contracting, payee and collection disclosure", () => {
  const q = quote();
  const html = render({
    ...q,
    internalCostMinor: "SECRET-COST",
    staffNotes: "SECRET-NOTE",
    lines: [
      {
        ...q.lines[0],
        lineId: "line-7",
        serviceName: "Fictional Driver",
        contractName: "Fictional Agency",
        payeeName: "Fictional Payee",
        collectionNotice: "Payment collected on behalf of provider",
        providerId: "SECRET-ID",
        partyDifferenceReason: "SECRET-EVIDENCE",
        collection: { note: "SECRET-COLLECTION" },
      },
    ],
  });
  for (const text of [
    "Fictional Driver",
    "Fictional Agency",
    "Fictional Payee",
    "Payment collected on behalf of provider",
  ])
    assert.ok(html.includes(text), text);
  assert.doesNotMatch(html, /SECRET-/);
});
test("public quote content is escaped and historical null optional text is tolerated", () => {
  const html = render({
    ...quote(),
    scope: null,
    included: null,
    title: "<img src=x onerror=alert(1)>",
  });
  assert.ok(html.includes("&lt;img"));
  assert.doesNotMatch(html, /<img\b/);
});
for (const status of ["sent", "accepted", "superseded", "withdrawn"])
  test(`quote ${status} remains a read-only historical document`, () => {
    assert.doesNotMatch(render(quote(status)), /<(button|input|form)\b/);
  });
for (const patch of [
  { totalMinor: null },
  { totalMinor: -1 },
  { totalMinor: 1.5 },
  { currency: "invalid" },
  { lines: [{ label: "Bad", quantity: 2, unitMinor: NaN }] },
])
  test(`malformed quote amount/currency shows an error instead of a partial price ${JSON.stringify(patch)}`, () => {
    const html = render({ ...quote(), ...patch });
    assert.match(html, /role="alert"/);
    assert.doesNotMatch(html, /NaN|125.50/);
  });

for (const currency of ["JPY", "ZZZ"])
  test(`projected quote refuses unsupported currency ${currency} before rounding`, () => {
    const html = render(
      publicQuote({
        ...quote(),
        currency,
        totalMinor: 1,
        lines: [{ label: "Fee", quantity: 1, unitMinor: 1 }],
      }),
    );
    assert.match(html, /role="alert"/);
    assert.doesNotMatch(html, /Total:/);
  });
for (const patch of [
  { totalMinor: 0, lines: [{ label: "Fee", quantity: 1, unitMinor: 1 }] },
  { totalMinor: 100, lines: [] },
  { totalMinor: 100, lines: [{ label: "Fee", quantity: 1, unitMinor: null }] },
  { totalMinor: 150, lines: [{ label: "Fee", quantity: 1.5, unitMinor: 100 }] },
  { totalMinor: 10001, lines: [{ label: "Fee", quantity: 10001, unitMinor: 1 }] },
  { totalMinor: 100000001, lines: [{ label: "Fee", quantity: 1, unitMinor: 100000001 }] },
  { totalMinor: 1000010000, lines: [{ label: "Fee", quantity: 10000, unitMinor: 100001 }] },
  {
    totalMinor: 31,
    lines: Array.from({ length: 31 }, () => ({ label: "Fee", quantity: 1, unitMinor: 1 })),
  },
])
  test(`projected inconsistent or unsupported quote fee structure cannot show a normal total ${JSON.stringify(patch)}`, () => {
    const html = render(publicQuote({ ...quote(), ...patch }));
    assert.match(html, /role="alert"/);
    assert.doesNotMatch(html, /Total:/);
  });
test("a legitimate zero-price nonempty quote and expired historical document remain readable", () => {
  const html = render(
    publicQuote({
      ...quote(),
      expiresAt: "2020-01-01T12:00:00Z",
      totalMinor: 0,
      lines: [{ label: "Free help", quantity: 1, unitMinor: 0 }],
    }),
  );
  assert.match(html, /Free help/);
  assert.match(html, /0.00/);
  assert.doesNotMatch(html, /role="alert"/);
});

test("mobile quotes name the currency and distinguish an expired offer from an accepted one", () => {
  const past = { ...quote(), expiresAt: "2020-02-01T12:00:00Z" };
  assert.match(render(past), /CNY/);
  assert.match(render(past), /Expired/);
  assert.match(render(past, "zh"), /已过期/);
  assert.doesNotMatch(render({ ...past, status: "accepted" }), /Expired/);
});
