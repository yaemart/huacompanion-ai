import assert from "node:assert/strict";
import type { Payload } from "payload";
import type { Staff } from "../../payload-types";
import { readAccessCases, readAccessQuotes } from "../../src/server/customer/business-projection";
import { businessTransaction } from "../../src/server/business/service";
import { customerAccessWriteToken } from "../../src/server/customer/access-trusted";
import { parseAccessPage } from "../../src/lib/customer-access";
import { businessCase, businessCustomer, businessGrant } from "./customer-business-fixture";

// A/B and the visitor are labels for distinct mandates. Current grants attach to accounts and cases.
export async function mixedOrders(p: Payload, admin: Staff) {
  const shared = await businessCustomer(p);
  const handover = await businessCustomer(p);
  const visitor = await businessCustomer(p);
  const a = await businessCase(p, admin);
  const b = await businessCase(p, admin);
  const rental = await businessCase(p, admin);
  const second = await businessCase(p, admin);
  const page = { page: 1, limit: 25 };
  const grant = (account: number, id: number) =>
    businessGrant(p, admin, account, "service-case", id);
  const original = await grant(shared.account.id, a.c.id);
  await grant(shared.account.id, b.c.id);
  await businessGrant(p, admin, shared.account.id, "service-case", a.c.id, "confirm-quote");
  await grant(visitor.account.id, rental.c.id);
  await businessGrant(p, admin, visitor.account.id, "service-case", rental.c.id, "confirm-quote");
  const list = async (who: typeof shared) =>
    (await readAccessCases(p, who.identity, page)).docs
      .map((c) => [c.id, c.capabilities.confirmQuote])
      .sort((x, y) => Number(x[0]) - Number(y[0]));
  const hidden = async (who: typeof shared, id: number) =>
    assert.rejects(readAccessQuotes(p, who.identity, id, page), { status: 404 });
  assert.deepEqual(await list(shared), [
    [a.c.id, true],
    [b.c.id, false],
  ]);
  assert.deepEqual(await list(visitor), [[rental.c.id, true]]);
  assert.deepEqual(await list(handover), []);
  for (const who of [handover, shared]) await hidden(who, rental.c.id);
  await hidden(visitor, a.c.id);
  await hidden(shared, second.c.id);
  assert.throws(() => parseAccessPage(new URLSearchParams("subject=A")));
  await businessTransaction(p, (req) =>
    p.update({
      collection: "customer-grant-sources",
      id: original.source.id,
      req,
      context: { customerAccessWriteToken },
      data: {
        revokedAt: new Date().toISOString(),
        revokedBy: admin.id,
        revocationReason: "Fictional representative replaced",
      },
    }),
  );
  await grant(handover.account.id, a.c.id);
  assert.deepEqual(await list(shared), [[b.c.id, false]]);
  await hidden(shared, a.c.id);
  assert.deepEqual(await list(handover), [[a.c.id, false]]);
  await hidden(handover, b.c.id);
  await hidden(handover, second.c.id);
  console.log(
    "PASS mixed orders: two explicit mandates on one account, view-only successor, isolated visitor and ungranted repeat order",
  );
}

// Simulated handoff into the existing native form. No external principal or model is trusted.
export async function draftHandoff(p: Payload) {
  const { randomUUID } = await import("node:crypto");
  const { validateSupportDraft } = await import("../../src/lib/support");
  const { saveIntake, IntakeConflict } = await import("../../src/server/intake");
  const counts = async () =>
    Promise.all(
      (["inquiries", "service-cases", "customer-business-grants"] as const).map(
        async (collection) => (await p.count({ collection })).totalDocs,
      ),
    );
  const before = await counts();
  const email = randomUUID() + "@example.invalid";
  for (const [index, people] of ["3", "1"].entries()) {
    const draft = validateSupportDraft({
      city: "Shanghai",
      people,
      purpose: index ? "Personal rental" : "Company reception",
    });
    for (const forbidden of [
      "representedParty",
      "consent",
      "passport",
      "applicationID",
      "sourceRevision",
    ])
      assert.throws(() => validateSupportDraft({ ...draft, [forbidden]: "untrusted" }));
    const values = {
      ...draft,
      categories: ["business"],
      datesUnknown: true,
      email,
      language: "English",
      name: "Fictional visitor",
    };
    const key = randomUUID();
    const input = { kind: "request", locale: "en", values };
    await assert.rejects(saveIntake(input, key), /Invalid intake/);
    assert.deepEqual(await counts(), [before[0] + index, before[1], before[2]]);
    const approved = { ...input, values: { ...values, consent: true } };
    const original = await saveIntake(approved, key);
    const retry = await saveIntake(approved, key);
    assert.equal(retry.reference, original.reference);
    assert.equal(retry.duplicate, true);
    await assert.rejects(
      saveIntake({ ...approved, values: { ...approved.values, people: "4" } }, key),
      IntakeConflict,
    );
    assert.deepEqual(await counts(), [before[0] + index + 1, before[1], before[2]]);
  }
  console.log(
    "PASS A02 simulation: no consent no inquiry, two native submissions, one per key, no case or grant",
  );
}
