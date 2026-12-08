import test from "node:test";
import assert from "node:assert/strict";
import { parseQuoteV3Create } from "../src/lib/quote-v3-input.ts";

const now = "2026-12-08T00:00:00.000Z";
const company = () => ({ kind: "company", basisRef: "fictional-company", duty: " Coordinate " });
const provider = () => ({
  kind: "provider",
  id: 12,
  basisRef: "fictional-contract",
  duty: "Deliver",
});
function line() {
  return {
    clientLineKey: "first",
    label: " Fictional assistance ",
    quantity: 2,
    productKey: "sh-arrival-assistance",
    actionCode: "arrival-coordination",
    unit: "per-action",
    priceID: 31,
    capabilityID: 41,
    serviceWindow: {
      city: "shanghai",
      language: "en",
      startsAt: "2026-12-10T09:00:00+08:00",
      endsAt: "2026-12-10T10:00:00+08:00",
    },
    fulfillment: "direct",
    responsibility: {
      execution: { kind: "staff", id: 11, basisRef: "fictional-qualification", duty: "Assist" },
      undertaking: company(),
      contracting: company(),
      payee: company(),
      aftercare: company(),
      huaCommitment: { ...company(), limitations: "No third-party outcome guaranteed" },
    },
    paymentArrangement: {
      kind: "pay-hua",
      thirdPartyFeeNote: "No additional provider fee",
      depositNote: "No deposit",
      collection: null,
    },
    adjustment: null as null | { unitMinor: number; reason: string; customerNote: string },
    conditionsAcknowledgement: null as string | null,
  };
}
function intent() {
  return {
    protocol: "quote-v3",
    action: "quote",
    expectedActorID: 7,
    caseID: 8,
    expectedCaseRevision: 1,
    operationKey: "12345678-1234-4234-8234-123456789ABC",
    quote: {
      title: " Fictional quote ",
      scope: "Shanghai assistance",
      included: "Coordination",
      excluded: "Professional decisions",
      terms: "Changes require a new agreement",
      currency: "CNY",
      expiresAt: "2026-12-09T08:00:00+08:00",
      termsSource: { kind: "manual", note: "Fictional test terms" },
      lines: [line()],
    },
  };
}
type Input = ReturnType<typeof intent>;
function rejected(change: (input: Input) => unknown) {
  const input = intent();
  const changed = change(input);
  assert.throws(() => parseQuoteV3Create(changed ?? input, now));
}

test("normalizes complete create intent without changing or retaining its input objects", () => {
  const input = intent();
  const before = JSON.stringify(input);
  const result = parseQuoteV3Create(input, now);
  assert.equal(result.operationKey, "12345678-1234-4234-8234-123456789abc");
  assert.equal(result.quote.title, "Fictional quote");
  assert.equal(result.quote.lines[0].label, "Fictional assistance");
  assert.equal(result.quote.lines[0].responsibility.undertaking.duty, "Coordinate");
  assert.equal(result.quote.expiresAt, "2026-12-09T00:00:00.000Z");
  assert.deepEqual(result.quote.lines[0].serviceWindow, {
    city: "shanghai",
    language: "en",
    startsAt: "2026-12-10T01:00:00.000Z",
    endsAt: "2026-12-10T02:00:00.000Z",
  });
  assert.equal(JSON.stringify(input), before);
  input.quote.lines[0].responsibility.execution.duty = "Changed later";
  assert.equal(result.quote.lines[0].responsibility.execution.duty, "Assist");
  assert.equal(Object.hasOwn(result.quote.lines[0], "costVersionID"), false);
  assert.equal(Object.hasOwn(result.quote, "totalMinor"), false);
});

test("keeps unknown cost selection distinct from explicit zero price adjustment", () => {
  const input = intent();
  Object.assign(input.quote.lines[0], { costVersionID: null });
  input.quote.lines[0].adjustment = { unitMinor: 0, reason: "Waived", customerNote: "No charge" };
  const parsed = parseQuoteV3Create(input, now);
  assert.equal(parsed.quote.lines[0].costVersionID, null);
  assert.deepEqual(parsed.quote.lines[0].adjustment, {
    unitMinor: 0,
    reason: "Waived",
    customerNote: "No charge",
  });
  Object.assign(input.quote.lines[0], { costVersionID: 45 });
  assert.equal(parseQuoteV3Create(input, now).quote.lines[0].costVersionID, 45);
  Object.assign(input.quote.lines[0], { costVersionID: 0 });
  assert.throws(() => parseQuoteV3Create(input, now));
});

test("accepts explicit supplier, professional coordination and documented non-execution parties", () => {
  const input = intent();
  const row = input.quote.lines[0];
  row.fulfillment = "supplier";
  Object.assign(row.responsibility, { execution: provider(), payee: provider() });
  row.paymentArrangement.kind = "pay-third-party";
  Object.assign(row.responsibility, {
    contracting: {
      kind: "manual",
      name: "Fictional agency",
      basisRef: "test-evidence",
      duty: "Contract",
    },
  });
  assert.equal(
    parseQuoteV3Create(input, now).quote.lines[0].responsibility.execution.kind,
    "provider",
  );
  row.fulfillment = "professional-coordination";
  assert.equal(
    parseQuoteV3Create(input, now).quote.lines[0].fulfillment,
    "professional-coordination",
  );
  Object.assign(row.responsibility, { payee: company() });
  Object.assign(row.paymentArrangement, {
    kind: "hua-collects-for-third-party",
    collection: {
      beneficiary: provider(),
      reason: "One payment",
      customerNote: "Collected for agency",
    },
  });
  assert.equal(
    parseQuoteV3Create(input, now).quote.lines[0].paymentArrangement.collection?.beneficiary.id,
    12,
  );
});

test("accepts explicit template/source provenance and all registered actions and supported languages", () => {
  const input = intent();
  Object.assign(input, {
    source: { baseQuoteID: 9, sourceUpdatedAt: "2026-12-07T08:00:00+08:00" },
  });
  Object.assign(input.quote, {
    termsSource: {
      kind: "template",
      templateKey: "arrival-standard",
      sourceUpdatedAt: "2026-12-07T00:00:00Z",
    },
  });
  for (const [productKey, actionCode] of [
    ["sh-arrival-assistance", "arrival-checklist"],
    ["sh-driving-assistance", "driving-booking"],
    ["sh-car-rental-coordination", "rental-handover"],
  ]) {
    Object.assign(input.quote.lines[0], { productKey, actionCode });
    for (const language of ["zh", "en", "es", "fr", "de", "it", "ar"]) {
      input.quote.lines[0].serviceWindow.language = language;
      const parsed = parseQuoteV3Create(input, now);
      assert.equal(parsed.source?.sourceUpdatedAt, "2026-12-07T00:00:00.000Z");
      assert.equal(parsed.quote.lines[0].actionCode, actionCode);
    }
  }
});

test("rejects omitted public contract, server fields, cross-currency and unrecognized actions", () => {
  for (const field of [
    "title",
    "scope",
    "included",
    "excluded",
    "terms",
    "currency",
    "expiresAt",
    "termsSource",
    "lines",
  ]) {
    rejected((v) => {
      Reflect.deleteProperty(v.quote, field);
    });
  }
  for (const field of [
    "lineId",
    "unitMinor",
    "currency",
    "priceSnapshot",
    "scopeSnapshot",
    "costMinor",
    "totalMinor",
  ]) {
    rejected((v) => {
      Object.assign(v.quote.lines[0], { [field]: 1 });
    });
  }
  for (const field of ["totalMinor", "lineFormat", "contractFingerprint", "reviewStatus"]) {
    rejected((v) => {
      Object.assign(v.quote, { [field]: "untrusted" });
    });
  }
  for (const field of ["teamID", "actor", "unknownField"]) {
    rejected((v) => {
      Object.assign(v, { [field]: 1 });
    });
  }
  rejected((v) => {
    v.action = "send";
  });
  rejected((v) => {
    v.protocol = "quote-v2";
  });
  rejected((v) => {
    v.quote.lines[0].actionCode = "driving-booking";
  });
});

test("requires all six responsibilities, safe payees, execution entities and explicit payment agreement", () => {
  for (const role of [
    "execution",
    "undertaking",
    "contracting",
    "payee",
    "aftercare",
    "huaCommitment",
  ]) {
    rejected((v) => {
      Reflect.deleteProperty(v.quote.lines[0].responsibility, role);
    });
  }
  for (const role of ["execution", "payee"]) {
    rejected((v) => {
      Object.assign(v.quote.lines[0].responsibility, {
        [role]: { kind: "manual", name: "X", basisRef: "Y", duty: "Z" },
      });
    });
  }
  rejected((v) => {
    Object.assign(v.quote.lines[0].responsibility, {
      payee: { kind: "staff", id: 1, basisRef: "X", duty: "Y" },
    });
  });
  rejected((v) => {
    Object.assign(v.quote.lines[0].responsibility, { execution: provider() });
  });
  rejected((v) => {
    v.quote.lines[0].fulfillment = "supplier";
  });
  rejected((v) => {
    Reflect.deleteProperty(v.quote.lines[0].responsibility.huaCommitment, "limitations");
  });
  rejected((v) => {
    Object.assign(v.quote.lines[0].responsibility.payee, { name: "Invented override" });
  });
  rejected((v) => {
    v.quote.lines[0].paymentArrangement.kind = "pay-third-party";
  });
  rejected((v) => {
    v.quote.lines[0].paymentArrangement.kind = "hua-collects-for-third-party";
  });
  rejected((v) => {
    v.quote.lines[0].paymentArrangement.depositNote = "";
  });
});

test("bounds integer IDs, UUIDs, revisions, quantities, per-unit adjustments and aggregate lower bound", () => {
  for (const value of [0, -1, 1.5, "7", 2147483648, NaN, Infinity]) {
    rejected((v) => {
      Object.assign(v, { expectedActorID: value });
    });
    rejected((v) => {
      Object.assign(v.quote.lines[0], { priceID: value });
    });
  }
  for (const value of [0, 1.2, Number.MAX_SAFE_INTEGER + 1]) {
    rejected((v) => {
      v.expectedCaseRevision = value;
    });
  }
  for (const value of [
    "not-a-key",
    "00000000-0000-0000-0000-000000000000",
    "12345678-1234-9234-8234-123456789abc",
  ]) {
    rejected((v) => {
      v.operationKey = value;
    });
  }
  for (const value of [0, 10001, 1.5, NaN]) {
    rejected((v) => {
      v.quote.lines[0].quantity = value;
    });
  }
  for (const unitMinor of [-1, 100000001, 0.5, NaN, Infinity]) {
    rejected((v) => {
      v.quote.lines[0].adjustment = { unitMinor, reason: "test", customerNote: "test" };
    });
  }
  rejected((v) => {
    v.quote.lines[0].quantity = 11;
    v.quote.lines[0].adjustment = { unitMinor: 100000000, reason: "test", customerNote: "test" };
  });
  const input = intent();
  input.quote.lines[0].quantity = 10;
  input.quote.lines[0].adjustment = { unitMinor: 100000000, reason: "test", customerNote: "test" };
  assert.equal(parseQuoteV3Create(input, now).quote.lines[0].quantity, 10);
  input.quote.lines.push({
    ...line(),
    clientLineKey: "second",
    adjustment: { unitMinor: 1, reason: "test", customerNote: "test" },
  });
  assert.throws(() => parseQuoteV3Create(input, now));
});

test("rejects invalid/ambiguous instants, past windows and invalid expiry using the injected clock", () => {
  for (const value of [
    "2026-12-10T09:00:00",
    "2026-02-30T00:00:00Z",
    "2026-12-10T09:00:00.0001Z",
    "2026-12-10T01:00:00Zjunk",
  ]) {
    rejected((v) => {
      v.quote.lines[0].serviceWindow.startsAt = value;
    });
  }
  rejected((v) => {
    v.quote.lines[0].serviceWindow.startsAt = "2026-12-07T00:00:00Z";
  });
  rejected((v) => {
    v.quote.lines[0].serviceWindow.endsAt = v.quote.lines[0].serviceWindow.startsAt;
  });
  rejected((v) => {
    v.quote.expiresAt = now;
  });
  rejected((v) => {
    v.quote.expiresAt = "2027-12-10T00:00:00Z";
  });
  rejected((v) => {
    v.quote.lines[0].serviceWindow.city = "beijing";
  });
  rejected((v) => {
    v.quote.lines[0].serviceWindow.language = "unknown";
  });
  assert.throws(() => parseQuoteV3Create(intent(), "bad-clock"));
  assert.throws(() => parseQuoteV3Create(intent(), "2026-12-11T00:00:00Z"));
});

test("rejects sparse/oversized/duplicate lines, accessors, symbols and exotic prototypes without invoking getters", () => {
  rejected((v) => {
    v.quote.lines = [];
  });
  rejected((v) => {
    v.quote.lines = Array.from({ length: 31 }, (_, n) => ({ ...line(), clientLineKey: String(n) }));
  });
  rejected((v) => {
    v.quote.lines = new Array(1);
  });
  rejected((v) => {
    v.quote.lines.push(line());
  });
  rejected((v) => {
    v.quote.lines[0].label = "x".repeat(201);
  });
  rejected((v) => {
    v.quote.terms = "x".repeat(4001);
  });
  rejected((v) => {
    v.quote.lines[0].adjustment = { unitMinor: 0, reason: "", customerNote: "note" };
  });
  rejected((v) => {
    Object.assign(v.quote.lines, { unexpected: true });
  });
  rejected((v) => {
    Object.assign(v, { [Symbol("extra")]: 1 });
  });
  rejected((v) => {
    Object.setPrototypeOf(v.quote.lines[0], { inherited: true });
  });
  let invoked = 0;
  for (const target of ["root", "party", "array"] as const) {
    const input = intent();
    const object =
      target === "root"
        ? input
        : target === "party"
          ? input.quote.lines[0].responsibility.execution
          : input.quote.lines;
    Object.defineProperty(object, target === "root" ? "caseID" : target === "party" ? "id" : "0", {
      enumerable: true,
      get() {
        invoked++;
        return 1;
      },
    });
    assert.throws(() => parseQuoteV3Create(input, now));
  }
  assert.equal(invoked, 0);
});

test("rejects visually empty required contract text while preserving substantive multilingual text", () => {
  for (const empty of ["\u200b", "\u2060", "\u200d", "\u202a\u202c", "\u0301", " \t\n\u200b"]) {
    rejected((v) => {
      v.quote.lines[0].responsibility.huaCommitment.limitations = empty;
    });
    rejected((v) => {
      v.quote.lines[0].responsibility.undertaking.duty = empty;
    });
    rejected((v) => {
      Object.assign(v.quote.lines[0].responsibility, {
        contracting: { kind: "manual", name: empty, basisRef: "test-evidence", duty: "Contract" },
      });
    });
    rejected((v) => {
      v.quote.lines[0].adjustment = { unitMinor: 0, reason: "Waived", customerNote: empty };
    });
  }
  const input = intent();
  input.quote.lines[0].responsibility.huaCommitment.limitations =
    " 中文 👩‍💻 العربية हिन्दी e\u0301 ";
  assert.equal(
    parseQuoteV3Create(input, now).quote.lines[0].responsibility.huaCommitment.limitations,
    "中文 👩‍💻 العربية हिन्दी e\u0301",
  );
});

test("rejects NUL and unpaired UTF-16 before an intent can reach text/jsonb storage", () => {
  for (const invalid of [
    "\u0000",
    "Visible\u0000hidden",
    "\ud800",
    "Visible\udc00",
    "\ud800X\udc00",
  ]) {
    rejected((v) => {
      v.quote.lines[0].label = invalid;
    });
    rejected((v) => {
      v.quote.terms = invalid;
    });
  }
  const input = intent();
  input.quote.lines[0].label = "Fictional 😀 assistance";
  assert.equal(parseQuoteV3Create(input, now).quote.lines[0].label, "Fictional 😀 assistance");
});

test("does not accept Hangul fillers or braille blank as a complete responsibility", () => {
  for (const blank of ["\u3164", "\uffa0", "\u2800", "\u115f", "\u1160"]) {
    rejected((v) => {
      v.quote.lines[0].responsibility.huaCommitment.limitations = blank;
    });
  }
  const input = intent();
  input.quote.lines[0].responsibility.huaCommitment.limitations = "한글 👩‍💻 e\u0301";
  assert.equal(
    parseQuoteV3Create(input, now).quote.lines[0].responsibility.huaCommitment.limitations,
    "한글 👩‍💻 e\u0301",
  );
});

test("captures the dense creation lines before a changing input can shorten the result", () => {
  const input = intent();
  let reads = 0;
  input.quote.lines = new Proxy(input.quote.lines, {
    get(target, key, receiver) {
      if (key === "length") return reads++ < 6 ? 1 : 0;
      return Reflect.get(target, key, receiver);
    },
  });
  const result = parseQuoteV3Create(input, now);
  assert.equal(result.quote.lines.length, 1);
  assert.deepEqual(parseQuoteV3Create(result, now), result);
});
