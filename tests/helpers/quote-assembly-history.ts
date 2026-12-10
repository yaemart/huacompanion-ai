import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { quoteV3Transaction } from "../../src/server/business/quote-v3-transaction";
import {
  reserveQuoteV3ID,
  insertQuoteV3Stored,
  insertQuoteV3CatalogLinks,
} from "../../src/server/business/quote-v3-storage";
import { insertQuoteV3Costs } from "../../src/server/business/quote-v3-cost-storage";
import { quoteContractFingerprintV3 } from "../../src/lib/quote-v3-contract";
import type { QuoteV3CreateIntent } from "../../src/lib/quote-v3-types";
import type { AssemblyFixture, AssemblyResolve } from "./quote-assembly-fixture";

export async function quoteAssemblyHistory(
  f: AssemblyFixture,
  intent: QuoteV3CreateIntent,
  resolve: AssemblyResolve,
  result: Awaited<ReturnType<AssemblyResolve>>,
) {
  await f.p.create({
    collection: "service-quotes",
    data: {
      serviceCase: f.own.c.id,
      createdBy: f.operator.id,
      dedupe: randomUUID(),
      revision: 1,
      status: "draft",
      title: "Fictional historical company",
      scope: "Explicit",
      included: "Explicit",
      excluded: "Explicit",
      terms: "Explicit",
      currency: "CNY",
      lineFormat: 2,
      totalMinor: 10000,
      expiresAt: f.at(48),
      lines: [
        {
          lineId: randomUUID(),
          label: "Fictional",
          quantity: 1,
          unitMinor: 10000,
          serviceSource: "company",
          payeeName: "Fictional historic company two",
        },
      ],
    },
  });
  // Compatibility fixture uses the real B03/B04 storage primitives; no B07 command is implied.
  await quoteV3Transaction(f.p, async (req) => {
    const root = { ...result.quote, id: await reserveQuoteV3ID(f.p, req), revision: 2 };
    const quote = { ...root, contractFingerprint: quoteContractFingerprintV3(root) };
    const bundle = { quote, teamID: result.teamID, lines: result.lines };
    await insertQuoteV3Stored(f.p, req, quote, { createdBy: f.operator.id, dedupe: randomUUID() });
    await insertQuoteV3CatalogLinks(f.p, req, bundle);
    await insertQuoteV3Costs(f.p, req, bundle);
  });
  await f.p.updateGlobal({
    slug: "public-company-settings",
    user: f.admin,
    data: { companyName: "Fictional current company name" },
  });
  for (const name of ["Fictional historic company two", "Fictional verified HUA company"]) {
    const bad = structuredClone(intent);
    Reflect.set(bad.quote.lines[0].responsibility, "contracting", {
      kind: "manual",
      name,
      basisRef: "basis",
      duty: "duty",
    });
    await assert.rejects(() => resolve(bad), { status: 409 });
  }
  await f.p.updateGlobal({
    slug: "public-company-settings",
    user: f.admin,
    data: { companyName: "Fictional verified HUA company" },
  });
  console.log(
    "PASS B06b actual B03/B04 stored bundle compatibility and legacy/format3 historical company aliases after rename",
  );
}
