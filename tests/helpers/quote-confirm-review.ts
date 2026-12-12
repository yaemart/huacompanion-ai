import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mock } from "node:test";
import type { Payload } from "payload";
import type pg from "pg";
import type { ServiceQuote } from "../../payload-types";
import { quoteConfirmFixture, type VerifyReferencesUnderTest } from "./quote-confirm-fixture";
import { quoteCommandFixture } from "./quote-command-fixture";
import { assemblyProvider } from "./quote-assembly-fixture";
import { approveSingleUnknownLifecycle } from "./quote-lifecycle-fixture";
import { quoteV3Action } from "../../src/server/business/quote-v3-service";
import { databaseFingerprints } from "./database-fingerprints";

export async function quoteConfirmReview(
  p: Payload,
  db: pg.Client,
  verify: VerifyReferencesUnderTest,
  mode: "foundation" | "command" = "foundation",
) {
  const batch = mode === "command" ? "B11b" : "B11a";
  await (async () => {
    const f = await quoteConfirmFixture(p);
    const draft = await quoteV3Action(p, f.x.f.actor, {
      ...f.x.f.intent,
      operationKey: randomUUID(),
      expectedCaseRevision: (await p.findByID({ collection: "service-cases", id: f.x.saved.case }))
        .revision,
    });
    const before = await databaseFingerprints(db);
    for (const id of [2147483647, draft.quote]) {
      await assert.rejects(() => verify(p, f.principal, { ...f.body, quote: id }), { status: 404 });
      assert.deepEqual(await databaseFingerprints(db), before);
    }
    const sent = await quoteConfirmFixture(p);
    const stable = await databaseFingerprints(db);
    const find = p.db.findOne.bind(p.db);
    let hit = false;
    p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
      const value = await find(args);
      if (args.collection === "service-quote-v3-receipts") {
        hit = true;
        return null;
      }
      return value;
    }) as typeof find;
    try {
      await assert.rejects(() => verify(p, sent.principal, sent.body), { status: 503 });
      assert.equal(hit, true);
    } finally {
      p.db.findOne = find;
    }
    assert.deepEqual(await databaseFingerprints(db), stable);
    console.log(
      `PASS ${batch} review I01 hidden draft and absent404; sent missing evidence503; zero writes`,
    );
  })();
  for (const over of [false, true]) {
    const f = await quoteConfirmFixture(p, false, true);
    await p.update({
      collection: "customer-sessions",
      id: f.customer.session.id,
      data: { expiresAt: new Date(Date.parse(f.x.quote.expiresAt) + 86400000).toISOString() },
    });
    const before = await databaseFingerprints(db);
    const find = p.db.findOne.bind(p.db);
    let hit = false;
    p.db.findOne = (async (args: Parameters<typeof find>[0]) => {
      const value = await find(args);
      if (!hit && args.collection === "providers") {
        hit = true;
        mock.timers.enable({
          apis: ["Date"],
          now: Date.parse(f.x.quote.lines[0].serviceWindow.startsAt) + (over ? 1 : 0),
        });
      }
      return value;
    }) as typeof find;
    try {
      if (over) await assert.rejects(() => verify(p, f.principal, f.body), { status: 409 });
      else
        assert.deepEqual(await verify(p, f.principal, f.body), {
          case: f.x.saved.case,
          quote: f.body.quote,
        });
      assert.equal(hit, true, "advance after capability check at final beneficiary read");
    } finally {
      p.db.findOne = find;
      mock.timers.reset();
    }
    if (mode === "command" && !over) {
      const row = await f.row();
      assert.equal(row!.status, "accepted");
      assert.equal(row!.confirmedAt, f.x.quote.lines[0].serviceWindow.startsAt);
    } else {
      assert.deepEqual(await databaseFingerprints(db), before);
      assert.equal((await f.row())!.status, "sent");
    }
    console.log(
      `PASS ${batch} review I02 final service start ${over ? "crossed409" : "equal endpoint allowed"}`,
    );
  }
  for (const kind of ["manual", "provider", "beneficiary"] as const) {
    const name =
      kind === "beneficiary"
        ? "Fictional independent provider"
        : `Historical alias ${randomUUID()}`;
    async function makeTarget() {
      const f = await quoteConfirmFixture(p, false, kind === "beneficiary");
      let target = f.body;
      if (kind !== "beneficiary") {
        const body = structuredClone(f.x.f.intent);
        body.operationKey = randomUUID();
        body.expectedCaseRevision = (
          await p.findByID({ collection: "service-cases", id: f.x.saved.case })
        ).revision;
        const provider = kind === "provider" ? await assemblyProvider(f.x.f) : null;
        if (provider)
          await p.update({
            collection: "providers",
            id: provider.id,
            user: f.x.f.admin,
            data: { organisation: name },
          });
        body.quote.lines[0].responsibility.contracting = provider
          ? {
              kind: "provider",
              id: provider.id,
              basisRef: "Explicit independent contract basis",
              duty: "Public contracting duty",
            }
          : {
              kind: "manual",
              name,
              basisRef: "Explicit independent contract basis",
              duty: "Public contracting duty",
            };
        const replacement = await approveSingleUnknownLifecycle(p, f.x.f, body);
        await quoteV3Action(p, f.x.f.actor, await replacement.send());
        const row = await p.db.findOne<ServiceQuote>({
          collection: "service-quotes",
          where: { id: { equals: replacement.quote.id } },
        });
        assert.ok(row);
        target = {
          ...f.body,
          quote: row.id,
          expectedQuoteUpdatedAt: row.updatedAt,
          expectedQuoteFingerprint: replacement.quote.contractFingerprint,
        };
      }
      return { f, target };
    }
    const { f, target } = await makeTarget();
    const control = mode === "command" ? await makeTarget() : { f, target };
    const before = await databaseFingerprints(db);
    assert.deepEqual(await verify(p, control.f.principal, control.target), {
      case: control.f.x.saved.case,
      quote: control.target.quote,
    });
    if (mode === "foundation") assert.deepEqual(await databaseFingerprints(db), before);
    const originalName = f.x.quote.lines[0].responsibilitySnapshot.huaCommitment.name;
    const g = await quoteCommandFixture(p);
    await p.updateGlobal({
      slug: "public-company-settings",
      user: g.admin,
      data: { companyName: name },
    });
    await quoteV3Action(p, g.actor, g.intent);
    await p.updateGlobal({
      slug: "public-company-settings",
      user: g.admin,
      data: { companyName: originalName, allowQuoteCollection: kind === "beneficiary" },
    });
    assert.equal(
      (await p.findGlobal({ slug: "public-company-settings" })).allowQuoteCollection,
      kind === "beneficiary",
    );
    const stable = await databaseFingerprints(db);
    if (mode === "command") {
      assert.deepEqual(await verify(p, control.f.principal, control.target), {
        case: control.f.x.saved.case,
        quote: control.target.quote,
        duplicate: true,
      });
      assert.deepEqual(await databaseFingerprints(db), stable);
    }
    await assert.rejects(() => verify(p, f.principal, target), { status: 409 });
    assert.deepEqual(await databaseFingerprints(db), stable);
    console.log(
      `PASS ${batch} review I03 historical ` +
        kind +
        " alias409 after independent eligible control; zero writes",
    );
  }
}
