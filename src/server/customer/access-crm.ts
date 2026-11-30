import type { TxReq } from "./access-types";
import type { Payload } from "payload";
import type { CustomerGrantSource } from "../../../payload-types";
import { sql } from "@payloadcms/db-postgres";
import { relationID, type Staff } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { type AccessTarget, type GrantReceipt } from "../../lib/customer-access";
import { executeSQL } from "../db-types";
import { accessRows } from "./business-projection";
import { accessTrack } from "./access-read";
import { requireAccessTarget } from "./access-auth";
import { legacySourceDigest } from "./access-preview";
import { readCoverage, legacyCoverageComplete } from "./access-coverage";
import { mutateGrantWithinTransaction } from "./access-command";
export async function requireLegacyCoverage(p: Payload, legacyLinkID: number, req: TxReq) {
  const link = await p.findByID({
    collection: "customer-inquiry-links",
    id: legacyLinkID,
    req,
    depth: 0,
    disableErrors: true,
  });
  if (!link) throw new CrmError("旧授权覆盖不可用", 503);
  if ((await accessTrack(p, Number(relationID(link.customer)), req)) !== "v1")
    throw new CrmError("请先核对旧客户授权", 409);
  const marker = (
    await accessRows(
      p,
      "customer-access-cutovers",
      { customer: { equals: relationID(link.customer) } },
      req,
    )
  )[0];
  const entry = readCoverage(marker?.coverage)?.find((c) => c.legacyLinkID === legacyLinkID);
  if (!entry) throw new CrmError("旧授权覆盖不可用", 503);
  if (entry.sourceDigest !== legacySourceDigest(link)) throw new CrmError("旧授权来源已变化", 409);
  if (!(await legacyCoverageComplete(p, legacyLinkID, req)))
    throw new CrmError("旧授权覆盖不可用", 503);
  return { link, entry };
}
export async function revokeSelected(
  p: Payload,
  staff: NonNullable<Staff>,
  sources: CustomerGrantSource[],
  reason: string,
  req: TxReq,
  inquiryID: number,
) {
  const chosen = [];
  for (const source of sources) {
    const grant = await p.findByID({
      collection: "customer-business-grants",
      id: Number(relationID(source.grant)),
      req,
      depth: 0,
    });
    const target: AccessTarget = {
      kind: grant.targetKind,
      id: Number(relationID(grant.targetKind === "inquiry" ? grant.inquiry : grant.serviceCase)),
    };
    if ((await requireAccessTarget(p, staff, target, req)).inquiryID !== inquiryID)
      throw new CrmError("授权来源与咨询不一致", 503);
    chosen.push({ source, grant, target });
  }
  if (new Set(chosen.map((r) => r.grant.id)).size !== chosen.length)
    throw new CrmError("授权来源重复，请核对", 503);
  chosen.sort(
    (a, b) => Number(a.grant.capability !== "view") - Number(b.grant.capability !== "view"),
  );
  const result: GrantReceipt[] = [];
  for (const { source, grant, target } of chosen) {
    if (
      (await p.findByID({ collection: "customer-grant-sources", id: source.id, req, depth: 0 }))
        .revokedAt
    )
      continue;
    const slots = await accessRows(
      p,
      "customer-business-grants",
      {
        and: [
          { customer: { equals: relationID(grant.customer) } },
          { targetKind: { equals: target.kind } },
          { [target.kind === "inquiry" ? "inquiry" : "serviceCase"]: { equals: target.id } },
        ],
      },
      req,
    );
    const receipt = await mutateGrantWithinTransaction(
      p,
      staff,
      {
        action: "revoke-source",
        operationKey: "00000000-0000-4000-8000-000000000000",
        expectedActorID: Number(staff.id),
        customerID: Number(relationID(grant.customer)),
        target,
        capability: grant.capability,
        sourceID: source.id,
        reason,
        expected: {
          view: slots.find((g) => g.capability === "view")?.revision ?? 0,
          confirm: slots.find((g) => g.capability === "confirm-quote")?.revision ?? 0,
        },
      },
      req,
    );
    result.push({ ...receipt, replayed: false });
  }
  return result;
}
export async function revokeCrmAccessSources(
  p: Payload,
  staff: NonNullable<Staff>,
  linkID: number,
  linkRevision: number,
  reason: string,
  req: TxReq,
) {
  const rows = await accessRows(
    p,
    "customer-grant-sources",
    {
      and: [
        { crmLink: { equals: linkID } },
        { crmLinkRevision: { equals: linkRevision } },
        { kind: { equals: "crm-link" } },
        { revokedAt: { exists: false } },
      ],
    },
    req,
  );
  const link = await p.findByID({ collection: "crm-inquiry-links", id: linkID, req, depth: 0 });
  const receipts = await revokeSelected(
    p,
    staff,
    rows,
    reason,
    req,
    Number(relationID(link.inquiry)),
  );
  return {
    changedCount: receipts.reduce((n, r) => n + r.changedCount, 0),
    remainingIndependentAccess: await remainingCrmAccess(p, Number(relationID(link.inquiry)), req),
  };
}
export async function remainingCrmAccess(
  p: Payload,
  inquiryID: number,
  req: TxReq,
): Promise<boolean> {
  const legacy = await accessRows(
    p,
    "customer-inquiry-links",
    {
      and: [{ inquiry: { equals: inquiryID } }, { active: { equals: true } }],
    },
    req,
  );
  for (const link of legacy)
    if ((await accessTrack(p, Number(relationID(link.customer)), req)) === "legacy") return true;
  const remaining = await executeSQL(
    p,
    (await req.transactionID)!,
    sql`SELECT EXISTS (
    SELECT 1 FROM customer_business_grants g JOIN customer_grant_sources s ON s.grant_id=g.id
    WHERE g.capability='view' AND s.revoked_at IS NULL AND (
      (g.target_kind='inquiry' AND g.inquiry_id=${inquiryID}) OR
      (g.target_kind='service-case' AND g.service_case_id IN (SELECT id FROM service_cases WHERE inquiry_id=${inquiryID}))
    )) AS remaining`,
  );
  return remaining.rows[0].remaining === true;
}

export async function assertCrmLegacyCoverage(p: Payload, inquiryID: number, req: TxReq) {
  const rows = await executeSQL(
    p,
    (await req.transactionID)!,
    sql`
    SELECT id::text AS id,customer_id AS customer FROM customer_inquiry_links
      WHERE inquiry_id=${inquiryID} AND active=true
    UNION SELECT e->>'legacyLinkID' AS id,c.customer_id AS customer FROM customer_access_cutovers c
      CROSS JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(c.coverage::jsonb)='array'
        THEN c.coverage::jsonb ELSE '[]'::jsonb END) e WHERE e->>'inquiryID'=${String(inquiryID)}
    UNION SELECT s.legacy_link_id::text AS id,g.customer_id AS customer
      FROM customer_grant_sources s JOIN customer_business_grants g ON g.id=s.grant_id
      WHERE s.kind='legacy-import' AND g.target_kind='inquiry' AND g.inquiry_id=${inquiryID}`,
  );
  for (const row of rows.rows) {
    const id = Number(row.id);
    if (!Number.isSafeInteger(id) || id < 1 || id > 2147483647)
      throw new CrmError("旧授权覆盖不可用", 503);
    const covered = await requireLegacyCoverage(p, id, req);
    if (Number(relationID(covered.link.customer)) !== Number(row.customer))
      throw new CrmError("旧授权覆盖不可用", 503);
  }
}

export { readStaffAccess } from "./access-staff";
export { previewImportedRevoke, executeImportedRevokeWithinTransaction } from "./access-imported";
