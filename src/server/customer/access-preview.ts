import { createHash } from "node:crypto";
import type { CollectionSlug, DataFromCollectionSlug, Payload, Where } from "payload";
import type { CustomerInquiryLink, Inquiry } from "../../../payload-types";
import { sql } from "@payloadcms/db-postgres";
import { executeSQL } from "../db-types";
import { isAdmin, relationID } from "../../cms/access";
import type { StaffAccessActor } from "../../lib/customer-access";
import { CrmError } from "../../lib/crm";
import { currentAccessStaff } from "./access-auth";
import { accessTrack } from "./access-read";
import { accessTransaction } from "./access-transaction";
import type { CutoverPreview, LegacyCoverage, TxReq } from "./access-types";
/** Persisted JSON needs complete canonical hashing, without the client-command depth limit. */
function hash(value: unknown): string {
  const digest = createHash("sha256");
  const pending: ({ value: unknown } | { text: string })[] = [{ value }];
  while (pending.length) {
    const item = pending.pop()!;
    if ("text" in item) {
      digest.update(item.text);
      continue;
    }
    const current = item.value;
    if (current !== null && typeof current === "object") {
      const array = Array.isArray(current);
      const keys = array ? Array.from(current.keys(), String) : Object.keys(current).sort();
      digest.update(array ? "[" : "{");
      pending.push({ text: array ? "]" : "}" });
      for (let i = keys.length - 1; i >= 0; i--) {
        pending.push({ value: (current as Record<string, unknown>)[keys[i]] });
        if (!array) pending.push({ text: `${JSON.stringify(keys[i])}:` });
        if (i > 0) pending.push({ text: "," });
      }
    } else {
      const text = JSON.stringify(current);
      if (text === undefined) throw new CrmError("预检摘要不可用", 503);
      digest.update(text);
    }
  }
  return digest.digest("hex");
}
const sourceSnapshot = (s: CustomerInquiryLink) => ({
  id: s.id,
  customer: relationID(s.customer) ?? null,
  inquiry: relationID(s.inquiry) ?? null,
  conversation: relationID(s.conversation) ?? null,
  verifiedBy: relationID(s.verifiedBy) ?? null,
  verificationReason: s.verificationReason ?? null,
  verifiedAt: s.verifiedAt ?? null,
  revokedBy: relationID(s.revokedBy) ?? null,
  revokedAt: s.revokedAt ?? null,
  revocationReason: s.revocationReason ?? null,
  active: s.active ?? null,
  dedupe: s.dedupe ?? null,
  createdAt: s.createdAt,
  updatedAt: s.updatedAt,
});
export const legacySourceDigest = (s: CustomerInquiryLink): string => hash(sourceSnapshot(s));
const positive = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;
const date = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value));

/** Follow actual adapter pagination; an adapter may cap pages below the requested limit. */
async function bounded<C extends CollectionSlug>(
  p: Payload,
  collection: C,
  where: Where,
  cap: number,
  req: TxReq,
): Promise<DataFromCollectionSlug<C>[]> {
  const docs: DataFromCollectionSlug<C>[] = [];
  for (let page = 1; ; page++) {
    const result = await p.find({ collection, where, req, depth: 0, sort: "id", limit: 50, page });
    if (result.docs.length === 0 && result.hasNextPage) throw new CrmError("预检分页不可用", 503);
    docs.push(...result.docs);
    if (docs.length > cap) return docs.slice(0, cap + 1);
    if (!result.hasNextPage) return docs;
  }
}
export async function previewCustomerCutover(
  p: Payload,
  actor: StaffAccessActor,
  customerID: number,
): Promise<CutoverPreview> {
  return accessTransaction(p, "read", async (req) => {
    const staff = await currentAccessStaff(p, actor, req);
    if (!isAdmin(staff)) throw new CrmError("仅管理员可预检", 403);
    return readCutoverBaseline(p, customerID, req);
  });
}
/** Internal baseline reader: caller supplies the locked access transaction and verified administrator. */
export async function readCutoverBaseline(
  p: Payload,
  customerID: number,
  req: TxReq,
): Promise<CutoverPreview> {
  if (!positive(customerID) || customerID > 2147483647) throw new CrmError("客户编号无效", 400);
  const account = await p.findByID({
    collection: "customer-accounts",
    id: customerID,
    depth: 0,
    req,
    disableErrors: true,
  });
  if (!account) throw new CrmError("客户不可用", 404);
  const blocked: CutoverPreview["blocked"] = [];
  const links: LegacyCoverage[] = [];
  const snapshot = {
    account: {
      id: account.id,
      active: account.active ?? null,
      verifiedAt: account.verifiedAt ?? null,
      updatedAt: account.updatedAt,
    },
    track: await accessTrack(p, customerID, req),
    sources: [] as unknown[],
    cases: [] as unknown[],
    inquiries: [] as { id: number; reference: string | null; updatedAt: string | null }[],
    conversations: [] as { id: number; inquiryLinks: unknown }[],
  };
  let cases: number[] = [];
  const result = (): CutoverPreview => ({
    customerID,
    expectedTrack: "legacy",
    baselineDigest: hash({
      ...snapshot,
      inquiries: [...snapshot.inquiries].sort((a, b) => a.id - b.id),
      conversations: [...snapshot.conversations].sort((a, b) => a.id - b.id),
    }),
    asOf: new Date().toISOString(),
    links: blocked.length ? [] : links,
    cases: blocked.length ? [] : cases,
    reviewCases: blocked.length ? [] : [...cases],
    blocked,
  });
  if (!account.active || !date(account.verifiedAt) || !date(account.updatedAt))
    blocked.push({ code: "inactive-account", referenceID: customerID });
  if (snapshot.track !== "legacy")
    blocked.push({ code: "track-conflict", referenceID: customerID });
  if (blocked.length) return result();
  const sources = await bounded(
    p,
    "customer-inquiry-links",
    { and: [{ customer: { equals: customerID } }, { active: { equals: true } }] },
    100,
    req,
  );
  snapshot.sources = sources.map(sourceSnapshot);
  if (sources.length > 100) {
    blocked.push({ code: "capacity", referenceID: customerID });
    return result();
  }
  const inquiries = new Map<number, Inquiry | null>();
  const conversations = new Map<number, { inquiryLinks: unknown }>();
  const conversationIDs = [
    ...new Set(sources.map((s) => relationID(s.conversation)).filter(positive)),
  ].sort((a, b) => a - b);
  if (conversationIDs.length) {
    const id = await req.transactionID;
    if (!id) throw new CrmError("预检需要事务", 503);
    // The support writer uses its own lock: one SELECT gives all raw conversations one snapshot.
    const stored = await executeSQL(
      p,
      id,
      sql`SELECT id, inquiry_links FROM support_conversations
      WHERE id IN (${sql.join(
        conversationIDs.map((value) => sql`${value}`),
        sql`, `,
      )}) ORDER BY id`,
    );
    for (const row of stored.rows as { id: number; inquiry_links: unknown }[]) {
      conversations.set(row.id, { inquiryLinks: row.inquiry_links });
      snapshot.conversations.push({ id: row.id, inquiryLinks: row.inquiry_links });
    }
  }
  const verifiers = new Map<number, boolean>();
  const invalid = (referenceID: number) => blocked.push({ code: "invalid-source", referenceID });
  for (const [index, s] of sources.entries()) {
    const inquiryID = relationID(s.inquiry),
      verifier = relationID(s.verifiedBy),
      conversationID = relationID(s.conversation) ?? null;
    if (
      !positive(s.id) ||
      relationID(s.customer) !== customerID ||
      !positive(inquiryID) ||
      !positive(verifier) ||
      (conversationID !== null && !positive(conversationID)) ||
      s.active !== true ||
      s.revokedAt ||
      relationID(s.revokedBy) != null ||
      (s.revocationReason != null && s.revocationReason !== "") ||
      typeof s.dedupe !== "string" ||
      !s.dedupe.trim() ||
      typeof s.verificationReason !== "string" ||
      s.verificationReason.trim().length < 10 ||
      s.verificationReason.length > 2000 ||
      !date(s.verifiedAt) ||
      !date(s.updatedAt) ||
      !date(s.createdAt)
    ) {
      invalid(s.id);
      continue;
    }
    if (!inquiries.has(inquiryID)) {
      const q = await p.findByID({
        collection: "inquiries",
        id: inquiryID,
        req,
        depth: 0,
        disableErrors: true,
      });
      inquiries.set(inquiryID, q ?? null);
      snapshot.inquiries.push({
        id: inquiryID,
        reference: q?.reference ?? null,
        updatedAt: q?.updatedAt ?? null,
      });
    }
    if (!verifiers.has(verifier))
      verifiers.set(
        verifier,
        !!(await p.findByID({
          collection: "staff",
          id: verifier,
          req,
          depth: 0,
          disableErrors: true,
        })),
      );
    const q = inquiries.get(inquiryID);
    if (!q || !q.reference || !verifiers.get(verifier)) {
      invalid(s.id);
      continue;
    }
    let messageState: LegacyCoverage["messageState"] = "unavailable";
    if (conversationID !== null) {
      const c = conversations.get(conversationID);
      if (!c) {
        invalid(s.id);
        continue;
      }
      const raw = c.inquiryLinks;
      if (
        Array.isArray(raw) &&
        raw.length === 1 &&
        raw[0] !== null &&
        typeof raw[0] === "object" &&
        !Array.isArray(raw[0]) &&
        "reference" in raw[0] &&
        raw[0].reference === q.reference
      )
        messageState = "available";
    }
    links.push({
      legacyLinkID: s.id,
      sourceDigest: hash(snapshot.sources[index]),
      inquiryID,
      caseIDs: [],
      conversationID,
      messageState,
    });
  }
  if (blocked.length) return result();
  if (inquiries.size) {
    const rows = await bounded(
      p,
      "service-cases",
      { inquiry: { in: [...inquiries.keys()] } },
      200,
      req,
    );
    snapshot.cases = rows.map((c) => ({
      id: c.id,
      inquiry: relationID(c.inquiry) ?? null,
      updatedAt: c.updatedAt,
    }));
    if (rows.length > 200) {
      blocked.push({ code: "capacity", referenceID: customerID });
      return result();
    }
    for (const c of rows) {
      const inquiryID = relationID(c.inquiry);
      if (
        !positive(c.id) ||
        !positive(inquiryID) ||
        !inquiries.has(inquiryID) ||
        !date(c.updatedAt)
      ) {
        invalid(c.id);
        continue;
      }
      for (const link of links) if (link.inquiryID === inquiryID) link.caseIDs.push(c.id);
    }
    cases = [...new Set(rows.map((c) => c.id))].sort((a, b) => a - b);
  }
  return result();
}
