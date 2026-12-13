import assert from "node:assert/strict";
import test from "node:test";
import {
  emptyAgreement,
  paymentChange,
  refreshedAgreement,
} from "../src/components/business/quote-v3/copy-agreement.ts";

const provider = { key: "provider:12", name: "登记机构" };
const company = { key: "company", name: "当前公司" };
const fields = { ...provider, duty: "对客职责", basis: "内部依据", manual: "" };
const options = { company: company.name, collect: true, members: [provider] };

test("switching payment relinquishes its payee, beneficiary and reasons independently of other responsibilities", () => {
  const agreement = {
    ...emptyAgreement(),
    roles: { beneficiary: fields, payee: fields, undertaking: fields },
    method: "hua-collects-for-third-party" as const,
    reason: "内部原因",
    note: "对客披露",
  };
  const next = paymentChange(agreement, "pay-hua");
  assert.deepEqual(next.roles, { undertaking: fields });
  assert.equal(next.reason, "");
  assert.equal(next.note, "");
  assert.equal(agreement.reason, "内部原因");
});

test("refreshed options withdraw closed collection and renamed parties, even when IDs and capability numbers survive", () => {
  const agreement = {
    ...emptyAgreement(),
    roles: {
      undertaking: fields,
      aftercare: { ...fields, ...company },
      execution: { ...fields, key: "cap:9/provider:12" },
      beneficiary: fields,
    },
    method: "hua-collects-for-third-party" as const,
    note: "旧披露",
    reason: "旧原因",
  };
  const next = refreshedAgreement(
    agreement,
    { ...options, collect: false, members: [{ ...provider, name: "新名称" }] },
    [{ key: "cap:9/provider:12", name: "新名称" }],
  );
  assert.equal(next.method, "");
  assert.deepEqual(Object.keys(next.roles), ["aftercare"]);
  assert.equal(next.note, "");
  assert.equal(next.reason, "");
  assert.equal(refreshedAgreement(next, options, []), next);
});
