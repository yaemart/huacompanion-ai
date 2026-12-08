import assert from "node:assert/strict";
import test from "node:test";
import {
  validateQuoteV3Stored,
  projectQuoteV3Public,
  quoteContractFingerprintV3,
} from "../src/lib/quote-v3-contract.ts";
import { quoteV3ContractFixture } from "./helpers/quote-v3-contract-fixture.ts";
import { quoteReviewProof } from "../src/server/business/quote-review.ts";
import type { ServiceQuote } from "../payload-types";

type Fixture = ReturnType<typeof quoteV3ContractFixture>;
function changed(change: (quote: Fixture) => void) {
  const quote = quoteV3ContractFixture();
  change(quote);
  return quote;
}
function signed(quote: Fixture) {
  return { ...quote, contractFingerprint: quoteContractFingerprintV3(quote) };
}

test("validates a complete historical contract without requiring a future window or unexpired quote", () => {
  const quote = quoteV3ContractFixture();
  const before = JSON.stringify(quote);
  assert.deepEqual(validateQuoteV3Stored(quote), quote);
  const projected = projectQuoteV3Public(quote);
  assert.deepEqual(projected, quote);
  assert.notEqual(projected.lines, quote.lines);
  assert.notEqual(projected.lines[0].responsibilitySnapshot, quote.lines[0].responsibilitySnapshot);
  projected.lines[0].responsibilitySnapshot.execution.duty = "Changed copy";
  assert.equal(JSON.stringify(quote), before);
});

test("uses the independently fixed quote-contract-v3 fingerprint vector", () => {
  const quote = quoteV3ContractFixture();
  assert.equal(
    quoteContractFingerprintV3(quote),
    "69ff46a6b2c3489969748ffc359afe342ed976e62e3e5a32529ee06de739dc65",
  );
  const reverse = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(reverse);
    if (!value || typeof value !== "object") return value;
    return Object.fromEntries(
      Object.entries(value)
        .reverse()
        .map(([key, row]) => [key, reverse(row)]),
    );
  };
  assert.equal(
    quoteContractFingerprintV3(reverse(quote)),
    "69ff46a6b2c3489969748ffc359afe342ed976e62e3e5a32529ee06de739dc65",
  );
  const equivalent = changed((q) => {
    q.title = " Fictional frozen quote ";
    q.lines[0].lineId = q.lines[0].lineId.toUpperCase();
    q.lines[0].serviceWindow.startsAt = "2025-01-10T09:00:00+08:00";
  });
  assert.equal(
    quoteContractFingerprintV3(equivalent),
    "69ff46a6b2c3489969748ffc359afe342ed976e62e3e5a32529ee06de739dc65",
  );
});

test("public hash and projection exclude private and mutable envelope data without serializing it", () => {
  const quote = quoteV3ContractFixture();
  const marker = "PRIVATE_COST_REASON_AND_STAFF_ID";
  const cost: { value: string; circular?: unknown } = { value: marker };
  cost.circular = cost;
  const envelope = {
    ...quote,
    status: "accepted",
    updatedAt: "2026-12-08T00:00:00.000Z",
    reviewReason: marker,
    createdBy: { id: 981, privatePersonnel: marker },
    costSnapshots: cost,
    privateReviewProof: marker,
  };
  assert.equal(quoteContractFingerprintV3(envelope), quote.contractFingerprint);
  assert.deepEqual(projectQuoteV3Public(envelope), quote);
  assert.equal(JSON.stringify(projectQuoteV3Public(envelope)).includes(marker), false);
  envelope.reviewReason = "OTHER_PRIVATE_REASON";
  envelope.costSnapshots.value = "OTHER_PRIVATE_COST";
  assert.equal(quoteContractFingerprintV3(envelope), quote.contractFingerprint);
});

test("binds identities, order, responsibility, dates, frozen price, public notes and terms source", () => {
  const original = quoteV3ContractFixture();
  for (const change of [
    (q: Fixture) => {
      q.id++;
    },
    (q: Fixture) => {
      q.serviceCase++;
    },
    (q: Fixture) => {
      q.revision++;
    },
    (q: Fixture) => {
      q.title = "Other title";
    },
    (q: Fixture) => {
      q.scope = "Other scope";
    },
    (q: Fixture) => {
      q.lines[0].label = "Other action label";
    },
    (q: Fixture) => {
      q.lines[0].responsibilitySnapshot.execution.name = "Other frozen entity";
    },
    (q: Fixture) => {
      q.lines[0].responsibilitySnapshot.huaCommitment.limitations = "Other limits";
    },
    (q: Fixture) => {
      q.lines[0].serviceWindow.endsAt = "2025-01-10T03:00:00Z";
    },
    (q: Fixture) => {
      q.lines[0].priceSnapshot.version++;
    },
    (q: Fixture) => {
      q.lines[0].priceSnapshot.taxNote = "Other tax treatment";
    },
    (q: Fixture) => {
      q.lines[0].adjustment!.customerNote = "Other public fee explanation";
    },
    (q: Fixture) => {
      q.lines[0].paymentArrangement.depositNote = "Different deposit agreement";
    },
    (q: Fixture) => {
      q.termsSource.note = "Other explicit terms provenance";
    },
    (q: Fixture) => {
      q.expiresAt = "2025-01-09T01:00:00Z";
    },
  ]) {
    const next = changed(change);
    assert.notEqual(quoteContractFingerprintV3(next), original.contractFingerprint);
    assert.throws(() => validateQuoteV3Stored(next));
    assert.doesNotThrow(() => validateQuoteV3Stored(signed(next)));
  }
  const ordered = changed((q) => {
    q.lines.push({
      ...structuredClone(q.lines[0]),
      lineId: "22345678-1234-4234-8234-123456789abc",
    });
    q.totalMinor = 40000;
  });
  const reversed = structuredClone(ordered);
  reversed.lines.reverse();
  assert.notEqual(quoteContractFingerprintV3(ordered), quoteContractFingerprintV3(reversed));
});

test("rejects incomplete, inconsistent or downgraded contracts as a whole rather than dropping bad lines", () => {
  for (const change of [
    (q: Fixture) => {
      q.lineFormat = 2;
    },
    (q: Fixture) => {
      q.contractSchema = 2;
    },
    (q: Fixture) => {
      q.totalMinor++;
    },
    (q: Fixture) => {
      q.termsRevision = "a".repeat(64);
    },
    (q: Fixture) => {
      q.lines[0].priceSnapshot.scopeRevision = "a".repeat(64);
    },
    (q: Fixture) => {
      q.lines[0].priceSnapshot.currency = "USD";
    },
    (q: Fixture) => {
      q.lines[0].priceSnapshot.unit = "per-hour";
    },
    (q: Fixture) => {
      q.lines[0].priceSnapshot.unitMinor++;
    },
    (q: Fixture) => {
      q.lines[0].adjustment = null;
    },
    (q: Fixture) => {
      q.lines[0].priceSnapshot.priceMode = "from";
    },
    (q: Fixture) => {
      q.lines[0].serviceWindow.endsAt = q.lines[0].priceSnapshot.validUntil;
    },
    (q: Fixture) => {
      q.lines[0].serviceWindow.startsAt = "2024-12-01T00:00:00Z";
    },
    (q: Fixture) => {
      q.lines.push(structuredClone(q.lines[0]));
      q.totalMinor = 40000;
    },
    (q: Fixture) => {
      q.lines = new Array(1);
    },
    (q: Fixture) => {
      Reflect.deleteProperty(q.lines[0].responsibilitySnapshot, "aftercare");
    },
    (q: Fixture) => {
      Object.assign(q.lines[0].responsibilitySnapshot.execution, { id: 42 });
    },
    (q: Fixture) => {
      Object.assign(q.lines[0].adjustment!, { reason: "PRIVATE_ADJUSTMENT" });
    },
    (q: Fixture) => {
      Object.assign(q.lines[0], { costVersionID: 45 });
    },
    (q: Fixture) => {
      q.lines[0].responsibilitySnapshot.execution.kind = "manual";
    },
    (q: Fixture) => {
      q.lines[0].paymentArrangement.kind = "pay-third-party";
    },
  ]) {
    const invalid = changed(change);
    assert.throws(() => quoteContractFingerprintV3(invalid));
    assert.throws(() => projectQuoteV3Public(invalid));
  }
});

test("supports explicit supplier collection and from-price disclosures without private reasons", () => {
  const quote = changed((q) => {
    const row = q.lines[0];
    row.fulfillment = "supplier";
    row.responsibilitySnapshot.execution = {
      kind: "provider",
      name: "Fictional provider",
      duty: "Deliver",
    };
    row.priceSnapshot.priceMode = "from";
    row.priceSnapshot.priceConditions = "Confirmed appointment";
    row.conditionsAcknowledgement = "Appointment confirmed";
    row.paymentArrangement.kind = "hua-collects-for-third-party";
    row.paymentArrangement.collection = {
      beneficiary: { kind: "provider", name: "Fictional provider", duty: "Deliver" },
      customerNote: "Collected for the disclosed provider",
    };
  });
  assert.deepEqual(
    projectQuoteV3Public(signed(quote)).lines[0].paymentArrangement,
    quote.lines[0].paymentArrangement,
  );
  Object.assign(quote.lines[0].paymentArrangement.collection!, {
    reason: "PRIVATE_COLLECTION_REASON",
  });
  assert.throws(() => quoteContractFingerprintV3(quote));
});

test("validates safe integer amounts and a genuinely free complete public contract", () => {
  const free = changed((q) => {
    q.lines[0].unitMinor = 0;
    q.lines[0].priceSnapshot.unitMinor = 0;
    q.lines[0].adjustment!.unitMinor = 0;
    q.totalMinor = 0;
  });
  assert.equal(validateQuoteV3Stored(signed(free)).totalMinor, 0);
  for (const quantity of [0, 10001, 1.5, NaN]) {
    assert.throws(() =>
      quoteContractFingerprintV3(
        changed((q) => {
          q.lines[0].quantity = quantity;
        }),
      ),
    );
  }
  for (const unitMinor of [-1, 100000001, 0.1, NaN, Infinity]) {
    assert.throws(() =>
      quoteContractFingerprintV3(
        changed((q) => {
          q.lines[0].unitMinor = unitMinor;
        }),
      ),
    );
  }
  const boundary = changed((q) => {
    q.lines[0].quantity = 10;
    q.lines[0].unitMinor = q.lines[0].priceSnapshot.unitMinor = 100000000;
    q.lines[0].adjustment!.unitMinor = 100000000;
    q.totalMinor = 1000000000;
  });
  assert.equal(validateQuoteV3Stored(signed(boundary)).totalMinor, 1000000000);
  boundary.lines[0].quantity = 11;
  boundary.totalMinor = 1100000000;
  assert.throws(() => quoteContractFingerprintV3(boundary));
});

test("rejects hidden fields, accessors and unsafe text without exposing or evaluating private input", () => {
  for (const value of ["\u200b", "Visible\u0000hidden", "Visible\ud800"]) {
    assert.throws(() =>
      quoteContractFingerprintV3(
        changed((q) => {
          q.lines[0].responsibilitySnapshot.huaCommitment.limitations = value;
        }),
      ),
    );
  }
  let invoked = 0;
  const quote = quoteV3ContractFixture();
  Object.defineProperty(quote.lines[0].priceSnapshot, "unitMinor", {
    get() {
      invoked++;
      return 10000;
    },
  });
  assert.throws(() => projectQuoteV3Public(quote));
  assert.equal(invoked, 0);
  const malformed = changed((q) => {
    Object.assign(q.lines[0], { privateReason: "PRIVATE_MARKER" });
  });
  assert.throws(
    () => projectQuoteV3Public(malformed),
    (error: unknown) => error instanceof Error && !error.message.includes("PRIVATE_MARKER"),
  );
  const prototype = changed((q) => {
    Object.setPrototypeOf(q.lines[0], { hidden: true });
  });
  assert.throws(() => quoteContractFingerprintV3(prototype));
});

test("keeps template provenance canonical while rejecting extra private source fields", () => {
  const quote = quoteV3ContractFixture();
  Object.assign(quote, {
    termsSource: {
      kind: "template",
      templateKey: "fictional-agreed-template",
      sourceUpdatedAt: "2024-12-01T08:00:00+08:00",
    },
  });
  const projected = projectQuoteV3Public(signed(quote));
  assert.deepEqual(projected.termsSource, {
    kind: "template",
    templateKey: "fictional-agreed-template",
    sourceUpdatedAt: "2024-12-01T00:00:00.000Z",
  });
  Object.assign(quote.termsSource, { privateSourceID: 999 });
  assert.throws(() => quoteContractFingerprintV3(quote));
});

test("preserves the pre-v3 format1 and format2 approval fingerprint byte contracts", () => {
  const quote: ServiceQuote = {
    id: 41,
    serviceCase: 5,
    revision: 3,
    dedupe: "draft",
    status: "draft",
    title: "Fictional offer",
    scope: "Site visit",
    included: "Interpreter",
    excluded: "Transport",
    terms: "Availability confirmed separately",
    currency: "CNY",
    lines: [{ label: "Visit", quantity: 1, unitMinor: 50000 }],
    totalMinor: 50000,
    expiresAt: "2026-11-21T09:00:00.000Z",
    createdBy: 11,
    createdAt: "2026-11-12T09:00:00.000Z",
    updatedAt: "2026-11-12T09:00:00.000Z",
  };
  assert.equal(
    quoteReviewProof(quote).quoteFingerprint,
    "3b72786400e69d5b11e369f9a005f9dfc2ee052708c026f024b60bb4d521015a",
  );
  assert.equal(
    quoteReviewProof({ ...quote, lineFormat: 2 }).quoteFingerprint,
    "fb2eafa70460368d588b5a40cd8c16a9963478f6c6c6db1e1c9179118bcac7a8",
  );
});

test("returns the captured validated fingerprint even if the input changes on another read", () => {
  const quote = quoteV3ContractFixture();
  let reads = 0;
  const changing = new Proxy(quote, {
    get(target, key, receiver) {
      if (key === "contractFingerprint")
        return reads++ === 0 ? target.contractFingerprint : "UNVALIDATED_SECOND_VALUE";
      return Reflect.get(target, key, receiver);
    },
  });
  assert.equal(projectQuoteV3Public(changing).contractFingerprint, quote.contractFingerprint);
});

test("requires substantive disclosure beyond Hangul fillers and braille blank", () => {
  for (const blank of ["\u3164", "\uffa0", "\u2800", "\u115f", "\u1160"]) {
    const quote = changed((q) => {
      q.lines[0].responsibilitySnapshot.huaCommitment.limitations = blank;
    });
    assert.throws(() => quoteContractFingerprintV3(quote));
  }
  const quote = changed((q) => {
    q.lines[0].responsibilitySnapshot.huaCommitment.limitations = "한글 👩‍💻 e\u0301";
  });
  assert.equal(
    projectQuoteV3Public(signed(quote)).lines[0].responsibilitySnapshot.huaCommitment.limitations,
    "한글 👩‍💻 e\u0301",
  );
});

test("captures dense line values once so successful projections always revalidate", () => {
  function changing(totalMinor: number) {
    const quote = quoteV3ContractFixture();
    let reads = 0;
    quote.totalMinor = totalMinor;
    quote.lines = new Proxy(quote.lines, {
      get(target, key, receiver) {
        if (key === "length") return reads++ < 5 ? 1 : 0;
        return Reflect.get(target, key, receiver);
      },
    });
    return quote;
  }
  assert.throws(() => quoteContractFingerprintV3(changing(0)));
  const projected = projectQuoteV3Public(changing(20000));
  assert.equal(projected.lines.length, 1);
  assert.deepEqual(validateQuoteV3Stored(projected), quoteV3ContractFixture());
});
