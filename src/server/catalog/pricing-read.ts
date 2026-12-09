import type { Payload, Where } from "payload";
import { isAdmin, isManager, relationID } from "../../cms/access";
import { parseVersionRead, projectCatalogVersion } from "../../lib/catalog-version-read";
import { CrmError } from "../../lib/crm";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { transactionSession } from "../db-types";
import { quoteV3Boundary } from "../business/quote-v3-transaction";
function fail(status: number): never {
  throw new CrmError("版本维护资料不可用", status);
}
export async function catalogVersionRead(p: Payload, user: CrmActor, input: unknown) {
  quoteV3Boundary(true);
  let q;
  try {
    q = parseVersionRead(input);
  } catch {
    return fail(400);
  }
  if (user?.collection !== "staff") return fail(403);
  let transactionID: string | number | null = null;
  let authorized = false;
  try {
    transactionID = await p.db.beginTransaction({ isolationLevel: "read committed" });
    if (!transactionID) return fail(503);
    const req = { transactionID };
    const db = transactionSession(p, transactionID).db;
    await db.execute("SET TRANSACTION READ ONLY");
    for (const lock of [726271, 726281, 726272])
      await db.execute(`SELECT pg_advisory_xact_lock_shared(${lock})`);
    const actor = await currentNativeActor(p, user, req);
    if (!isManager(actor) || actor.id !== q.expectedActorID) return fail(403);
    if (!isAdmin(actor) && relationID(actor.team) !== q.teamID) return fail(404);
    authorized = true;
    const and: Where[] = [{ team: { equals: q.teamID } }];
    if (q.kind === "cost")
      for (const field of ["staff", "provider", "capability"])
        and.push({
          or: [{ [field]: { exists: false } }, { [`${field}.team`]: { equals: q.teamID } }],
        });
    const common = {
      id: true,
      team: true,
      owner: true,
      reviewedBy: true,
      version: true,
      revision: true,
      state: true,
      validFrom: true,
      validUntil: true,
      reviewedAt: true,
      reviewReason: true,
      retireReason: true,
      productKey: true,
      actionCode: true,
      currency: true,
      unit: true,
      scopeRevision: true,
      definition: true,
    } as const;
    const result = await p.find({
      collection: `catalog-${q.kind}-versions`,
      req,
      depth: 0,
      overrideAccess: true,
      where: { and },
      sort: "id",
      page: q.page,
      limit: q.limit,
      select:
        q.kind === "price"
          ? common
          : { ...common, scenarioKey: true, staff: true, provider: true, capability: true },
    });
    const { totalDocs, docs, page, hasNextPage } = result;
    if (
      !Number.isSafeInteger(totalDocs) ||
      totalDocs < 0 ||
      page !== q.page ||
      result.limit !== q.limit ||
      hasNextPage !== q.page * q.limit < totalDocs ||
      !Array.isArray(docs) ||
      docs.length !== Math.min(q.limit, Math.max(0, totalDocs - (q.page - 1) * q.limit))
    )
      return fail(503);
    const projected = Array.from(docs, (row, index) => {
      if (
        !Object.hasOwn(docs, index) ||
        !row ||
        relationID(row.team) !== q.teamID ||
        (index > 0 && row.id <= docs[index - 1].id)
      )
        return fail(503);
      return projectCatalogVersion(q.kind, { ...row });
    });
    await p.db.commitTransaction(transactionID);
    return { docs: projected, totalDocs, page, hasNextPage };
  } catch (error) {
    if (transactionID) await p.db.rollbackTransaction(transactionID).catch(() => undefined);
    if (!authorized && error instanceof CrmError && [401, 403, 404].includes(error.status))
      return fail(error.status);
    return fail(503);
  }
}
