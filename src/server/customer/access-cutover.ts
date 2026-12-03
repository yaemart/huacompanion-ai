import type { Payload } from "payload";
import { isAdmin, relationID, type Staff } from "../../cms/access";
import { canonicalAccessBody, type StaffAccessActor } from "../../lib/customer-access";
import { CrmError } from "../../lib/crm";
import {
  parseCutoverCommand as parse,
  assertCutoverTransaction as guard,
} from "./access-cutover-input";
import { currentAccessStaff } from "./access-auth";
import { accessTransaction } from "./access-transaction";
import { readCutoverBaseline } from "./access-preview";
import { customerAccessReleased } from "./access-release";
import { customerAccessWriteToken } from "./access-trusted";
import { readAccessReceipt, writeAccessReceipt } from "./access-receipt";
import { readCoverage, legacyCoverageComplete } from "./access-coverage";
import type { CutoverCommand, CutoverReceipt, ImportedCoverage, TxReq } from "./access-types";
export { legacyCoverageComplete } from "./access-coverage";
const id = (v: unknown): v is number =>
  typeof v === "number" && Number.isSafeInteger(v) && v > 0 && v <= 2147483647;
const keys = (v: unknown, names: string[]): v is Record<string, unknown> =>
  !!v &&
  typeof v === "object" &&
  !Array.isArray(v) &&
  [Object.prototype, null].includes(Object.getPrototypeOf(v)) &&
  Reflect.ownKeys(v).every((k) => typeof k === "string" && names.includes(k));
export async function applyCustomerCutover(
  p: Payload,
  actor: StaffAccessActor,
  raw: unknown,
): Promise<CutoverReceipt> {
  if (!(await customerAccessReleased(p))) throw new CrmError("转换功能尚未开放", 503);
  return accessTransaction(p, "cutover", async (req) => {
    if (!(await customerAccessReleased(p, req))) throw new CrmError("转换功能尚未开放", 503);
    return executeCutoverWithinTransaction(p, actor, raw, req);
  });
}
export async function executeCutoverWithinTransaction(
  p: Payload,
  actor: StaffAccessActor,
  raw: unknown,
  req: TxReq,
): Promise<CutoverReceipt> {
  await guard(p, req);
  const input = parse(raw),
    staff = await currentAccessStaff(p, actor, req);
  if (!isAdmin(staff) || Number(staff.id) !== input.expectedActorID)
    throw new CrmError("无转换权限", 403);
  const account = await p.findByID({
    collection: "customer-accounts",
    id: input.customerID,
    req,
    depth: 0,
    disableErrors: true,
  });
  if (!account) throw new CrmError("客户不可用", 404);
  const canonical = canonicalAccessBody(input),
    principal = { kind: "staff" as const, id: Number(staff.id) };
  const prior = await readAccessReceipt(p, principal, input.operationKey, canonical, req);
  if (prior !== null) {
    if (!account.active || !account.verifiedAt) throw new CrmError("客户不可用", 404);
    const names = [
      "customerID",
      "cutoverID",
      "revision",
      "importedViews",
      "confirmedCases",
      "reviewCases",
    ];
    if (!keys(prior, names) || Object.keys(prior).length !== names.length || !id(prior.cutoverID))
      throw new CrmError("回执不可用", 503);
    const marker = await p.findByID({
      collection: "customer-access-cutovers",
      id: prior.cutoverID,
      depth: 0,
      req,
      disableErrors: true,
    });
    const coverage = marker && readCoverage(marker.coverage);
    if (
      !marker ||
      !coverage ||
      marker.kind !== "import" ||
      marker.revision !== 1 ||
      relationID(marker.customer) !== input.customerID ||
      relationID(marker.appliedBy) !== staff.id ||
      marker.baselineDigest !== input.baselineDigest
    )
      throw new CrmError("回执不可用", 503);
    const expectedSources = new Map(
      coverage.flatMap((entry) =>
        entry.sourceIDs.map((sourceID) => [sourceID, entry.legacyLinkID] as const),
      ),
    );
    const seen = new Set<number>();
    for (let page = 1; ; page++) {
      const rows = await p.find({
        collection: "customer-grant-sources",
        where: { cutover: { equals: marker.id } },
        depth: 0,
        sort: "id",
        limit: 100,
        page,
        req,
      });
      for (const source of rows.docs) {
        if (
          seen.has(source.id) ||
          source.kind !== "legacy-import" ||
          expectedSources.get(source.id) !== relationID(source.legacyLink)
        )
          throw new CrmError("回执覆盖不可用", 503);
        seen.add(source.id);
      }
      if (seen.size > expectedSources.size || (!rows.docs.length && rows.hasNextPage))
        throw new CrmError("回执覆盖不可用", 503);
      if (!rows.hasNextPage) break;
    }
    if (seen.size !== expectedSources.size) throw new CrmError("回执覆盖不可用", 503);
    for (const entry of coverage)
      if (!(await legacyCoverageComplete(p, entry.legacyLinkID, req)))
        throw new CrmError("回执覆盖不可用", 503);
    const cases = [...new Set(coverage.flatMap((c) => c.caseIDs))].sort((a, b) => a - b);
    const review = cases.filter((c) => !input.confirmations.some((e) => e.caseID === c));
    const views = new Set(
      coverage.flatMap((c) => [`inquiry:${c.inquiryID}`, ...c.caseIDs.map((v) => `case:${v}`)]),
    ).size;
    if (
      prior.customerID !== input.customerID ||
      prior.revision !== 1 ||
      prior.importedViews !== views ||
      prior.confirmedCases !== input.confirmations.length ||
      input.confirmations.some((c) => !cases.includes(c.caseID)) ||
      JSON.stringify(prior.reviewCases) !== JSON.stringify(review) ||
      JSON.stringify(marker.reviewCases) !== JSON.stringify(review)
    )
      throw new CrmError("回执不可用", 503);
    return { ...prior, replayed: true } as CutoverReceipt;
  }
  const result = await applyCutoverWithinTransaction(p, staff, input, req);
  await writeAccessReceipt(p, principal, input.operationKey, canonical, result, req);
  return { ...result, replayed: false };
}
/** Trusted internal caller supplies a currently verified administrator and the cutover transaction. */
export async function applyCutoverWithinTransaction(
  p: Payload,
  staff: NonNullable<Staff>,
  input: CutoverCommand,
  req: TxReq,
): Promise<Omit<CutoverReceipt, "replayed">> {
  await guard(p, req);
  if (!isAdmin(staff) || Number(staff.id) !== input.expectedActorID)
    throw new CrmError("无转换权限", 403);
  const preview = await readCutoverBaseline(p, input.customerID, req);
  if (
    preview.blocked.length ||
    preview.baselineDigest !== input.baselineDigest ||
    input.confirmations.some((c) => !preview.cases.includes(c.caseID))
  )
    throw new CrmError("转换基线已变化", 409);
  if (
    (
      await p.count({
        collection: "customer-business-grants",
        where: { customer: { equals: input.customerID } },
        req,
      })
    ).totalDocs
  )
    throw new CrmError("授权状态需核对", 409);
  const context = { ...req.context, customerAccessWriteToken },
    when = new Date().toISOString();
  const reviewCases = preview.cases.filter((c) => !input.confirmations.some((e) => e.caseID === c));
  const marker = await p.create({
    collection: "customer-access-cutovers",
    req,
    context,
    data: {
      customer: input.customerID,
      kind: "import",
      revision: 1,
      appliedBy: Number(staff.id),
      appliedAt: when,
      baselineDigest: preview.baselineDigest,
      coverage: [],
      reviewCases,
    },
  });
  const grants = new Map<string, number>(),
    coverage: ImportedCoverage[] = [];
  for (const link of preview.links) {
    const old = await p.findByID({
      collection: "customer-inquiry-links",
      id: link.legacyLinkID,
      depth: 0,
      req,
    });
    const sourceIDs: number[] = [];
    for (const target of [
      { kind: "inquiry" as const, id: link.inquiryID },
      ...link.caseIDs.map((id) => ({ kind: "service-case" as const, id })),
    ]) {
      const key = `${target.kind}:${target.id}`;
      let grant = grants.get(key);
      if (!grant) {
        const slot = await p.create({
          collection: "customer-business-grants",
          req,
          context,
          data: {
            customer: input.customerID,
            targetKind: target.kind,
            ...(target.kind === "inquiry" ? { inquiry: target.id } : { serviceCase: target.id }),
            capability: "view",
            revision: 1,
          },
        });
        grant = slot.id;
        grants.set(key, grant);
      }
      const source = await p.create({
        collection: "customer-grant-sources",
        req,
        context,
        data: {
          grant,
          kind: "legacy-import",
          legacyLink: link.legacyLinkID,
          cutover: marker.id,
          evidence: old.verificationReason,
          reason: input.reason,
          createdBy: Number(staff.id),
          grantedAt: when,
        },
      });
      sourceIDs.push(source.id);
    }
    coverage.push({ ...link, sourceIDs });
  }
  for (const confirmation of input.confirmations) {
    const grant = await p.create({
      collection: "customer-business-grants",
      req,
      context,
      data: {
        customer: input.customerID,
        targetKind: "service-case",
        serviceCase: confirmation.caseID,
        capability: "confirm-quote",
        revision: 1,
      },
    });
    await p.create({
      collection: "customer-grant-sources",
      req,
      context,
      data: {
        grant: grant.id,
        kind: "independent",
        evidence: confirmation.evidence,
        reason: input.reason,
        createdBy: Number(staff.id),
        grantedAt: when,
      },
    });
  }
  await p.update({
    collection: "customer-access-cutovers",
    id: marker.id,
    req,
    context,
    data: { coverage },
  });
  const result = {
    customerID: input.customerID,
    cutoverID: marker.id,
    revision: 1,
    importedViews: grants.size,
    confirmedCases: input.confirmations.length,
    reviewCases,
  };
  await p.create({
    collection: "audit-events",
    req,
    data: {
      entity: "customer-access",
      recordId: String(input.customerID),
      action: input.action,
      actor: Number(staff.id),
      fields: "cutover",
      after: result,
    },
  });
  return result;
}
