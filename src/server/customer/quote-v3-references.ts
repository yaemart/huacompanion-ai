import { requiresTerms } from "../finance/terms-scope";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Payload, PayloadRequest } from "payload";
import type { ServiceQuote } from "../../../payload-types";
import type { QuoteV3Stored, QuoteV3PrivateBundle } from "../../lib/quote-v3-types";
import { quoteV3Text, validateQuoteV3Stored } from "../../lib/quote-v3-contract";
import { validateQuoteV3Reference } from "../../lib/quote-v3-protocol";
import { normalizeVersionRecord } from "../../lib/catalog-version-storage";
import {
  capabilityFields,
  normalizeCapability,
  capabilityUsable,
  type CapabilityCandidate,
} from "../../lib/provider-capabilities";
import { relationID } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { quoteV3Session } from "../business/quote-v3-transaction";
import { quoteCompanyAliasCheck } from "../business/quote-v3-parties";

export const confirmFail = (status = 503): never => {
  throw new CrmError("当前报价不可确认，请保留原请求核实", status);
};
const digest = (parts: unknown[]) =>
  createHash("sha256").update(JSON.stringify(parts)).digest("hex");

export function requireConfirmationTime(q: QuoteV3Stored, at: string) {
  if (at >= q.expiresAt || q.lines.some((line) => line.serviceWindow.startsAt < at))
    return confirmFail(409);
}

/** The caller has authorized this case in the full quote transaction. */
export async function canOfferCustomerQuote(p: Payload, req: PayloadRequest, caseID: number) {
  const c = await p.findByID({ collection: "service-cases", id: caseID, depth: 0, req });
  const id = relationID(c.latestQuote);
  if (!id || c.stage !== "awaiting-confirmation" || (await requiresTerms(p, req, caseID)))
    return false;
  const meta = await p.db.findOne<ServiceQuote>({
    collection: "service-quotes",
    where: { id: { equals: id } },
    req,
  });
  if (
    meta?.lineFormat !== 3 ||
    meta.status !== "sent" ||
    meta.reviewStatus !== "approved" ||
    relationID(meta.serviceCase) !== caseID
  )
    return false;
  const inquiry = await p.findByID({
    collection: "inquiries",
    id: relationID(c.inquiry)!,
    depth: 0,
    req,
  });
  const team = relationID(inquiry.team);
  if (!team) return false;
  try {
    const q = validateQuoteV3Stored(meta);
    requireConfirmationTime(q, new Date().toISOString());
    await verifyConfirmationReferences(p, req, q, team);
    return true;
  } catch (error) {
    if (error instanceof CrmError && error.status === 409) return false;
    throw error;
  }
}

/** Used by the read-only offer and again under exclusive locks before confirmation. */
export async function verifyConfirmationReferences(
  p: Payload,
  req: PayloadRequest,
  q: QuoteV3Stored,
  team: number,
) {
  return verifyLines(p, req, q, team);
}

/** Trusted caller supplies the complete, signature-verified amendment bundle. */
export function verifyAmendmentReferences(
  p: Payload,
  req: PayloadRequest,
  bundle: QuoteV3PrivateBundle,
  team: number,
) {
  if (bundle.teamID !== team) return confirmFail(409);
  return verifyLines(p, req, bundle.quote, team, bundle);
}
async function verifyLines(
  p: Payload,
  req: PayloadRequest,
  q: QuoteV3Stored,
  team: number,
  amendment?: QuoteV3PrivateBundle,
) {
  await quoteV3Session(p, req);
  const settings = await p.findGlobal({ slug: "public-company-settings", req });
  const company = quoteV3Text(200)(settings.companyName);
  const isCompanyAlias = await quoteCompanyAliasCheck(p, req, company);
  type Row = { id: number } & Record<string, unknown>;
  const original = (collection: "provider-capabilities" | "catalog-price-versions", id: number) =>
    p.db.findOne<Row>({ collection, req, where: { id: { equals: id } } });
  type Entity = CapabilityCandidate["subject"] & { name: string };
  const entities = new Map<string, Entity>();
  const entity = async (kind: Entity["kind"], id: number): Promise<Entity> => {
    const key = `${kind}:${id}`;
    const cached = entities.get(key);
    if (cached) return cached;
    const row = await p.db.findOne<{ id: number } & Record<string, unknown>>({
      collection: kind === "staff" ? "staff" : "providers",
      req,
      where: { id: { equals: id } },
      select:
        kind === "staff"
          ? { name: true, team: true, active: true }
          : { organisation: true, team: true, status: true },
    });
    if (!row) return confirmFail(409);
    if (row.id !== id) return confirmFail();
    if (relationID(row.team) !== team) return confirmFail(409);
    const value = {
      kind,
      id,
      team,
      name: quoteV3Text(200)(row[kind === "staff" ? "name" : "organisation"]),
      active: row.active === true,
      status: typeof row.status === "string" ? row.status : undefined,
    };
    entities.set(key, value);
    return value;
  };
  const capability = async (id: number) => {
    const row = await original("provider-capabilities", id);
    if (!row || row.id !== id) return confirmFail();
    const definition = normalizeCapability(
      Object.fromEntries(capabilityFields.map((key) => [key, row[key]])),
    );
    if (definition.team !== team || !definition.checkedBy) return confirmFail(409);
    if (!(await entity("staff", definition.checkedBy)).active) return confirmFail(409);
    return {
      id,
      definition,
      owner: await entity("staff", definition.owner),
      subject: await entity(definition.subjectType, (definition.staff ?? definition.provider)!),
    };
  };
  for (const line of q.lines) {
    let r: ReturnType<typeof validateQuoteV3Reference>;
    if (amendment) {
      const ref = amendment.lines.find((l) => l.lineId === line.lineId)?.reference;
      if (!ref) return confirmFail();
      r = validateQuoteV3Reference(ref);
      if (!isDeepStrictEqual(r, ref)) return confirmFail();
    } else {
      const link = await p.db.findOne<{ id: number } & Record<string, unknown>>({
        collection: "service-quote-catalog-links",
        req,
        where: { quote: { equals: q.id }, lineId: { equals: line.lineId } },
      });
      if (!link) return confirmFail();
      r = validateQuoteV3Reference(link.definition);
      if (
        !isDeepStrictEqual(r, link.definition) ||
        link.quote !== q.id ||
        link.lineId !== line.lineId ||
        link.price !== r.priceID ||
        link.capability !== r.capabilityID ||
        link.staff !== (r.subjectType === "staff" ? r.subjectID : null) ||
        link.provider !== (r.subjectType === "provider" ? r.subjectID : null)
      )
        return confirmFail();
      if (link.team !== team) return confirmFail(409);
    }
    const row = await original("catalog-price-versions", r.priceID);
    if (!row || row.id !== r.priceID) return confirmFail();
    const price = normalizeVersionRecord("price", row, "read"),
      d = price.definition;
    if (
      d.kind !== "price" ||
      !["effective", "retired"].includes(price.state) ||
      Object.entries(price).some(([key, value]) => !isDeepStrictEqual(row[key], value)) ||
      price.team !== team ||
      price.productKey !== line.productKey ||
      price.actionCode !== line.actionCode ||
      price.version !== r.priceVersion ||
      digest(["quote-price-definition-v3", d]) !== r.priceDefinitionDigest
    )
      return confirmFail();
    if (
      Object.entries(line.priceSnapshot).some(
        ([key, value]) =>
          !isDeepStrictEqual(
            value,
            key === "scopeRevision"
              ? price.scopeRevision
              : key === "version"
                ? price.version
                : key === "unitMinor"
                  ? line.unitMinor
                  : Reflect.get(d, key),
          ),
      )
    )
      return confirmFail();
    const current = await capability(r.capabilityID);
    const backup = current.definition.backup ? await capability(current.definition.backup) : null;
    if (
      current.definition.subjectType !== r.subjectType ||
      current.subject.id !== r.subjectID ||
      !capabilityUsable(
        current,
        {
          productKey: line.productKey,
          actionCode: line.actionCode,
          ...line.serviceWindow,
          now: new Date().toISOString(),
          requireBackup: Boolean(backup),
        },
        backup,
      ).eligible ||
      digest([
        "quote-capability-definition-v3",
        current.definition,
        backup?.definition ?? null,
        [current.subject.kind, current.subject.id, current.subject.name],
        backup ? [backup.subject.kind, backup.subject.id, backup.subject.name] : null,
      ]) !== r.capabilityDefinitionDigest
    )
      return confirmFail(409);
    if (
      (line.adjustment === null) !== (r.adjustmentReason === null) ||
      (line.paymentArrangement.kind === "hua-collects-for-third-party") !==
        (r.collectionReason !== null)
    )
      return confirmFail();
    for (const [role, source] of Object.entries(r.responsibilitySources)) {
      const frozen = Reflect.get(line.responsibilitySnapshot, role);
      if (source.kind !== frozen.kind) return confirmFail();
      if ((source.kind === "manual" || source.kind === "provider") && isCompanyAlias(frozen.name))
        return confirmFail(409);
      if (source.kind === "company" && frozen.name !== company) return confirmFail(409);
      if (source.kind === "staff" || source.kind === "provider") {
        const e = await entity(source.kind, source.id);
        if (
          e.name !== frozen.name ||
          (e.kind === "staff" ? !e.active : !["verified", "contracted"].includes(String(e.status)))
        )
          return confirmFail(409);
        if (role === "execution" && e.id !== r.subjectID) return confirmFail();
      }
    }
    const collection = line.paymentArrangement.collection;
    if (collection) {
      if (r.collectionBeneficiary?.kind !== "provider") return confirmFail();
      const e = await entity("provider", r.collectionBeneficiary.id);
      if (
        settings.allowQuoteCollection !== true ||
        isCompanyAlias(e.name) ||
        e.name !== collection.beneficiary.name ||
        !["verified", "contracted"].includes(String(e.status))
      )
        return confirmFail(409);
    } else if (r.collectionBeneficiary !== null) return confirmFail();
  }
}
