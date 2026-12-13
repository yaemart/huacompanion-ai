import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { parseQuoteV3Create } from "../../lib/quote-v3-input";
import type { Payload, PayloadRequest, CollectionSlug, Where } from "payload";
import { isManager, relationID } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import {
  quoteV3Record as record,
  quoteV3Shape as shape,
  quoteV3Integer as integer,
  quoteV3Text as text,
  quoteV3Digest as digest,
} from "../../lib/quote-v3-contract";
import {
  parseCatalogVersionOptions,
  uniqueCatalogPriceOption,
  type CatalogVersionOptionsQuery,
  type PriceOption,
} from "../../lib/catalog-version-options";
import { normalizeVersionRecord } from "../../lib/catalog-version-storage";
import { versionUsable } from "../../lib/catalog-pricing";
import {
  capabilityFields,
  normalizeCapability,
  capabilityUsable,
  type CapabilityCandidate,
  type CapabilityDefinition,
} from "../../lib/provider-capabilities";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { requireAccessTarget } from "../customer/access-auth";
import { quoteV3Transaction, quoteV3Session } from "./quote-v3-transaction";
export { resolveQuoteCatalogInTransaction } from "./quote-v3-resolve";

const id = integer(2147483647);
const identity = shape({ expectedActorID: id, caseID: id, expectedCaseRevision: integer() }, true);
export const quoteCatalogFail = (status = 503): never => {
  throw new CrmError("当前报价选项不可用，请核对服务单和原引用", status);
};
export type QuoteCatalogScope = Readonly<{
  actorID: number;
  caseID: number;
  revision: number;
  teamID: number;
  manager: boolean;
}>;
const scopes = new WeakMap<QuoteCatalogScope, { p: Payload; req: PayloadRequest }>();
export async function quoteCatalogContext(
  p: Payload,
  user: CrmActor,
  target: { expectedActorID: number; caseID: number; expectedCaseRevision: number },
  req: PayloadRequest,
  write = false,
) {
  await quoteV3Session(p, req, write);
  const actor = await currentNativeActor(p, user, req);
  if (actor.id !== target.expectedActorID) return quoteCatalogFail(403);
  const access = await requireAccessTarget(
    p,
    actor,
    { kind: "service-case", id: id(target.caseID) },
    req,
  );
  if (!access.teamID) return quoteCatalogFail(404);
  const c = await p.findByID({
    collection: "service-cases",
    id: target.caseID,
    select: { revision: true },
    depth: 0,
    req,
  });
  if (c.revision !== target.expectedCaseRevision) return quoteCatalogFail(409);
  const scope = Object.freeze({
    actorID: actor.id,
    caseID: c.id,
    revision: c.revision,
    teamID: access.teamID,
    manager: isManager(actor),
  });
  scopes.set(scope, { p, req });
  return scope;
}
export async function requireQuoteCatalogScope(
  p: Payload,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
) {
  await quoteV3Session(p, req);
  const owner = scopes.get(scope);
  if (!owner || owner.p !== p || owner.req !== req) return quoteCatalogFail();
  return scope;
}
type Candidate = {
  candidate: CapabilityCandidate;
  definition: CapabilityDefinition;
  name: string;
  digest: string;
};
export async function quoteCatalogCandidates(
  p: Payload,
  req: PayloadRequest,
  scope: QuoteCatalogScope,
  query: CatalogVersionOptionsQuery,
  capabilityID?: number,
) {
  await requireQuoteCatalogScope(p, req, scope);
  if (query.teamID !== scope.teamID || query.expectedActorID !== scope.actorID)
    return quoteCatalogFail();
  const now = new Date().toISOString();
  const where = (extra: Where[] = []): Where => ({
    and: [{ team: { equals: scope.teamID } }, ...extra],
  });
  const find = async <T extends CollectionSlug>(collection: T, filter: Where, limit = 1001) => {
    const result = await p.find({ collection, where: filter, limit, req, depth: 0, sort: "id" });
    if (result.docs.length > 1000 || result.totalDocs > result.docs.length)
      return quoteCatalogFail();
    return result.docs;
  };
  const entity = async (kind: "staff" | "provider", value: number) => {
    const collection = kind === "staff" ? "staff" : "providers";
    const row = (
      await p.find({
        collection,
        where: where([{ id: { equals: value } }]),
        limit: 1,
        depth: 0,
        req,
        select:
          kind === "staff"
            ? { name: true, team: true, active: true }
            : { organisation: true, team: true, status: true },
      })
    ).docs[0];
    if (!row || row.id !== value || relationID(row.team) !== scope.teamID)
      return quoteCatalogFail();
    return {
      kind,
      id: value,
      team: scope.teamID,
      active: Reflect.get(row, "active") === true,
      status: Reflect.get(row, "status"),
      name: text(200)(Reflect.get(row, kind === "staff" ? "name" : "organisation")),
    };
  };
  const candidateFor = async (
    row: { id: number } & object,
    includeBackup = true,
  ): Promise<Candidate | null> => {
    const definition = normalizeCapability(
      Object.fromEntries(capabilityFields.map((field) => [field, Reflect.get(row, field)])),
    );
    if (
      definition.team !== scope.teamID ||
      definition.productKey !== query.productKey ||
      definition.actionCode !== query.actionCode ||
      definition.city !== query.city
    )
      return quoteCatalogFail();
    if (definition.reviewState !== "verified" || definition.accepting !== "open") return null;
    const owner = await entity("staff", definition.owner);
    const reviewer = definition.checkedBy ? await entity("staff", definition.checkedBy) : null;
    const subject = await entity(
      definition.subjectType,
      (definition.staff ?? definition.provider)!,
    );
    let backup: Candidate | null = null;
    if (includeBackup && definition.backup) {
      const rows = await find(
        "provider-capabilities",
        where([{ id: { equals: definition.backup } }]),
        1,
      );
      if (!rows.length) return quoteCatalogFail();
      backup = await candidateFor(rows[0], false);
      if (!backup) return null;
    }
    const candidate = { id: row.id, definition, owner, subject };
    if (
      !reviewer?.active ||
      !capabilityUsable(
        candidate,
        { ...query, now, requireBackup: Boolean(includeBackup && definition.backup) },
        backup?.candidate,
      ).eligible
    )
      return null;
    const digest = createHash("sha256")
      .update(
        JSON.stringify([
          "quote-capability-definition-v3",
          definition,
          backup?.definition ?? null,
          [subject.kind, subject.id, subject.name],
          backup ? [backup.candidate.subject.kind, backup.candidate.subject.id, backup.name] : null,
        ]),
      )
      .digest("hex");
    return { candidate, definition, name: subject.name, digest };
  };
  try {
    const prices = await find(
      "catalog-price-versions",
      where([
        { productKey: { equals: query.productKey } },
        { actionCode: { equals: query.actionCode } },
        { currency: { equals: query.currency } },
        { unit: { equals: query.unit } },
        { state: { equals: "effective" } },
        { validFrom: { less_than: query.endsAt } },
        { validUntil: { greater_than: query.startsAt } },
      ]),
    );
    if (prices.length > 1) return quoteCatalogFail();
    const price = uniqueCatalogPriceOption(prices, query, now);
    if (!price) return { price: null, capabilities: [], reference: null };
    const row = prices.find((row) => row.id === price.id)!;
    const stored = normalizeVersionRecord("price", record(row), "read");
    if (!versionUsable(stored, now)) return { price: null, capabilities: [], reference: null };
    const rows = await find(
      "provider-capabilities",
      where([
        { productKey: { equals: query.productKey } },
        { actionCode: { equals: query.actionCode } },
        { city: { equals: query.city } },
        ...(capabilityID === undefined ? [] : [{ id: { equals: capabilityID } }]),
      ]),
    );
    const capabilities = [];
    for (const row of rows) {
      const resolved = await candidateFor(row);
      if (resolved)
        capabilities.push({
          id: row.id,
          subject: {
            kind: resolved.definition.subjectType,
            id: resolved.candidate.subject.id,
            name: resolved.name,
          },
          definitionDigest: resolved.digest,
        });
    }
    const reference = {
      priceID: price.id,
      priceVersion: stored.version,
      priceRevision: stored.revision,
      priceDefinitionDigest: createHash("sha256")
        .update(JSON.stringify(["quote-price-definition-v3", stored.definition]))
        .digest("hex"),
      scopeRevision: digest(stored.scopeRevision),
    };
    return { price: capabilities.length ? price : null, capabilities, reference };
  } catch {
    return quoteCatalogFail();
  }
}
export async function quoteOptionsContext(
  p: Payload,
  req: PayloadRequest,
  user: CrmActor,
  input: unknown,
) {
  let target: ReturnType<typeof identity>;
  let values: Record<string, unknown>;
  try {
    values = record(input);
    target = identity(values);
    if (Object.hasOwn(values, "teamID")) return quoteCatalogFail(400);
  } catch {
    return quoteCatalogFail(400);
  }
  const scope = await quoteCatalogContext(p, user, target, req);
  let query: CatalogVersionOptionsQuery;
  try {
    const fields: Record<string, unknown> = { ...values, teamID: scope.teamID };
    delete fields.caseID;
    delete fields.expectedCaseRevision;
    query = parseCatalogVersionOptions(fields);
  } catch {
    return quoteCatalogFail(400);
  }
  return { scope, query };
}
export function quoteOptionReference(
  result: Awaited<ReturnType<typeof quoteCatalogCandidates>>,
  capability: { id: number; definitionDigest: string },
) {
  return createHash("sha256")
    .update(JSON.stringify([result.reference, capability.id, capability.definitionDigest]))
    .digest("hex");
}
export async function quoteCatalogOptions(
  p: Payload,
  user: CrmActor,
  input: unknown,
  expectedTeam?: number,
  includeParties = false,
) {
  return quoteV3Transaction(
    p,
    async (req) => {
      const { scope, query } = await quoteOptionsContext(p, req, user, input);
      if (expectedTeam !== undefined && scope.teamID !== expectedTeam) return quoteCatalogFail(409);
      if (includeParties && expectedTeam === undefined) return quoteCatalogFail(400);
      const result = await quoteCatalogCandidates(p, req, scope, query);
      const parties = includeParties
        ? await (await import("./quote-v3-parties")).quotePartyDirectory(p, req, scope)
        : null;
      return {
        price: result.price,
        ...(includeParties && { parties }),
        capabilities: result.capabilities.map((c) => {
          const catalogReference = includeParties ? quoteOptionReference(result, c) : undefined;
          return {
            id: c.id,
            subject: c.subject,
            ...(catalogReference && { catalogReference }),
            ...(catalogReference && scope.manager && { reference: catalogReference }),
          };
        }),
      };
    },
    { readOnly: true },
  );
}

type ReferenceResolution = {
  caseID: number;
  caseRevision: number;
  teamID: number;
  lines: {
    clientLineKey: string;
    price: PriceOption;
    scopeRevision: string;
    reference: Omit<
      NonNullable<Awaited<ReturnType<typeof quoteCatalogCandidates>>["reference"]>,
      "scopeRevision"
    > & {
      capabilityID: number;
      capabilityDefinitionDigest: string;
      subjectType: "staff" | "provider";
      subjectID: number;
    };
  }[];
};
/** Reference foundation only: parties, private cost and complete contract assembly belong to B06b. */
export async function resolveQuoteCatalogReferencesInTransaction(
  p: Payload,
  user: CrmActor,
  input: unknown,
  req: PayloadRequest,
  original?: ReferenceResolution,
): Promise<ReferenceResolution> {
  await quoteV3Session(p, req, true);
  let intent: ReturnType<typeof parseQuoteV3Create>;
  try {
    intent = parseQuoteV3Create(input, new Date().toISOString());
  } catch {
    return quoteCatalogFail(400);
  }
  const scope = await quoteCatalogContext(p, user, intent, req, true);
  if (!scope.manager && intent.quote.lines.some((line) => Object.hasOwn(line, "costVersionID")))
    return quoteCatalogFail(403);
  const lines = [];
  for (const line of intent.quote.lines) {
    const query = parseCatalogVersionOptions({
      expectedActorID: scope.actorID,
      teamID: scope.teamID,
      productKey: line.productKey,
      actionCode: line.actionCode,
      currency: intent.quote.currency,
      unit: line.unit,
      ...line.serviceWindow,
    });
    const result = await quoteCatalogCandidates(p, req, scope, query, line.capabilityID);
    const capability = result.capabilities.find((value) => value.id === line.capabilityID);
    if (
      !result.price ||
      !result.reference ||
      result.price.id !== line.priceID ||
      !capability ||
      (line.selection && line.selection.catalog !== quoteOptionReference(result, capability)) ||
      capability.subject.kind !== line.responsibility.execution.kind ||
      capability.subject.id !== line.responsibility.execution.id
    )
      return quoteCatalogFail(409);
    const { scopeRevision, ...priceReference } = result.reference;
    lines.push({
      clientLineKey: line.clientLineKey,
      price: result.price,
      scopeRevision,
      reference: {
        ...priceReference,
        capabilityID: capability.id,
        capabilityDefinitionDigest: capability.definitionDigest,
        subjectType: capability.subject.kind,
        subjectID: capability.subject.id,
      },
    });
  }
  const resolved = {
    caseID: scope.caseID,
    caseRevision: scope.revision,
    teamID: scope.teamID,
    lines,
  };
  if (original) {
    if (
      original.caseID !== resolved.caseID ||
      original.caseRevision !== resolved.caseRevision ||
      original.teamID !== resolved.teamID ||
      original.lines.length !== lines.length
    )
      return quoteCatalogFail(409);
    for (const [index, line] of lines.entries()) {
      const prior = original.lines[index];
      if (prior.reference.priceDefinitionDigest !== line.reference.priceDefinitionDigest)
        return quoteCatalogFail();
      if (
        prior.clientLineKey !== line.clientLineKey ||
        !isDeepStrictEqual(prior.reference, line.reference)
      )
        return quoteCatalogFail(409);
    }
  }
  return resolved;
}
