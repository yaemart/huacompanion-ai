import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { relationID } from "../../cms/access";
import { quoteV3Text } from "../../lib/quote-v3-contract";
import type {
  PartyIntent,
  PublicParty,
  QuoteV3FrozenLine,
  QuoteV3LineIntent,
  QuoteV3PrivateBundle,
} from "../../lib/quote-v3-types";
import { executeSQL } from "../db-types";
import { companyNameKey, companyNameKeys } from "./quote-lines";
import {
  quoteCatalogFail as fail,
  requireQuoteCatalogScope,
  type QuoteCatalogScope,
} from "./quote-v3-catalog";

import { quoteV3RoleKeys as roles } from "../../lib/quote-v3-types";
const nameKey = (name: string) =>
  companyNameKey(name)
    .replace(/[\p{C}\p{Default_Ignorable_Code_Point}\u2800]/gu, "")
    .normalize("NFKC");
/** Call after authorizing the case in the caller's owned transaction. */
export async function quoteCompanyAliasCheck(p: Payload, req: PayloadRequest, company: string) {
  const aliases = new Set(Array.from(await companyNameKeys(p, req, company), nameKey));
  const { rows } = await executeSQL(
    p,
    (await req.transactionID)!,
    sql`
    SELECT DISTINCT line->'responsibilitySnapshot'->'huaCommitment'->>'name' AS name
    FROM service_quotes CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(lines)='array' THEN lines ELSE '[]'::jsonb END
    ) AS line WHERE line_format=3`,
  );
  for (const row of rows) if (typeof row.name === "string") aliases.add(nameKey(row.name));
  return (name: string) => aliases.has(nameKey(name));
}
export async function quotePartyDirectory(
  p: Payload,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
) {
  await requireQuoteCatalogScope(p, req, scope);
  const settings = await p.findGlobal({
    slug: "public-company-settings",
    req,
    select: { companyName: true, allowQuoteCollection: true },
  });
  const name = (value: unknown) => {
    try {
      return quoteV3Text(200)(value);
    } catch {
      return "";
    }
  };
  const company = name(settings.companyName);
  if (!company) return null;
  const alias = await quoteCompanyAliasCheck(p, req, company);
  const common = { req, depth: 0, limit: 1001, sort: "id" };
  const team = { equals: scope.teamID };
  const staff = await p.find({
    ...common,
    collection: "staff",
    where: { team, active: { equals: true } },
    select: { name: true },
  });
  const providers = await p.find({
    ...common,
    collection: "providers",
    where: { team, status: { in: ["verified", "contracted"] } },
    select: { organisation: true },
  });
  if ([staff, providers].some((r) => r.totalDocs > 1000 || r.totalDocs !== r.docs.length))
    return null;
  const members = [
    ...staff.docs.map((s) => ({ key: "staff:" + s.id, name: name(s.name) })),
    ...providers.docs
      .map((s) => ({ key: "provider:" + s.id, name: name(s.organisation) }))
      .filter((s) => !alias(s.name)),
  ].filter((s) => s.name);
  return { company, collect: settings.allowQuoteCollection === true, members };
}
export async function quotePartyResolver(
  p: Payload,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
) {
  await requireQuoteCatalogScope(p, req, scope);
  const settings = await p.findGlobal({
    slug: "public-company-settings",
    req,
    select: { companyName: true, allowQuoteCollection: true },
  });
  let company: string;
  try {
    company = quoteV3Text(200)(settings.companyName);
  } catch {
    return fail();
  }
  const isCompanyAlias = await quoteCompanyAliasCheck(p, req, company);
  const names = new Map<string, string>();
  async function party(input: PartyIntent): Promise<PublicParty> {
    let name = company;
    if (input.kind === "manual") name = input.name;
    if (input.kind === "staff" || input.kind === "provider") {
      const key = `${input.kind}:${input.id}`;
      if (!names.has(key)) {
        const row = (
          await p.find({
            collection: input.kind === "staff" ? "staff" : "providers",
            req,
            depth: 0,
            limit: 1,
            where: { and: [{ id: { equals: input.id } }, { team: { equals: scope.teamID } }] },
            select:
              input.kind === "staff"
                ? { name: true, active: true, team: true }
                : { organisation: true, status: true, team: true },
          })
        ).docs[0];
        if (
          !row ||
          row.id !== input.id ||
          relationID(row.team) !== scope.teamID ||
          (input.kind === "staff"
            ? Reflect.get(row, "active") !== true
            : !["verified", "contracted"].includes(Reflect.get(row, "status")))
        )
          return fail(409);
        try {
          names.set(
            key,
            quoteV3Text(200)(Reflect.get(row, input.kind === "staff" ? "name" : "organisation")),
          );
        } catch {
          return fail();
        }
      }
      name = names.get(key)!;
    }
    if ((input.kind === "manual" || input.kind === "provider") && isCompanyAlias(name))
      return fail(409);
    return { kind: input.kind, name, duty: input.duty };
  }
  const source = (input: PartyIntent) => ({
    kind: input.kind,
    ...("id" in input ? { id: input.id } : {}),
    basisRef: input.basisRef,
  });
  return async (line: QuoteV3LineIntent) => {
    await requireQuoteCatalogScope(p, req, scope);
    const resolved = await Promise.all(
      roles.map(async (role) => [role, await party(line.responsibility[role])] as const),
    );
    const snapshot = Object.fromEntries(resolved) as QuoteV3FrozenLine["responsibilitySnapshot"];
    snapshot.huaCommitment = {
      ...snapshot.huaCommitment,
      kind: "company",
      limitations: line.responsibility.huaCommitment.limitations,
    };
    const sources = Object.fromEntries(
      roles.map((role) => [role, source(line.responsibility[role])]),
    ) as QuoteV3PrivateBundle["lines"][number]["reference"]["responsibilitySources"];
    const payment = line.paymentArrangement;
    let collection: QuoteV3FrozenLine["paymentArrangement"]["collection"] = null;
    if (payment.kind === "hua-collects-for-third-party") {
      if (settings.allowQuoteCollection !== true || !payment.collection) return fail(409);
      const beneficiary = await party(payment.collection.beneficiary);
      collection = {
        beneficiary: { ...beneficiary, kind: "provider" },
        customerNote: payment.collection.customerNote,
      };
    }
    if (line.selection) {
      const names = resolved.map(([, member]) => member.name);
      if (collection) names.push(collection.beneficiary.name);
      if (names.some((name, i) => name !== line.selection!.names[i])) return fail(409);
    }
    return {
      snapshot,
      sources,
      payment: {
        kind: payment.kind,
        thirdPartyFeeNote: payment.thirdPartyFeeNote,
        depositNote: payment.depositNote,
        collection,
      } as QuoteV3FrozenLine["paymentArrangement"],
    };
  };
}
