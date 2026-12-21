import type { Payload } from "payload";
import { CrmError } from "../../lib/crm";
import { ContentError } from "../content/error";
import { quoteSnapshotEnvironmentMatches, quoteSnapshotReleased } from "./quote-v3-release";

export function quoteRecoveryID(value: string | null) {
  if (!value || !/^[1-9]\d*$/.test(value) || Number(value) > 2147483647)
    throw new CrmError("Invalid team", 400);
  return Number(value);
}

const headers = { "Cache-Control": "no-store" };
export async function quoteHTTP(request: Request, handle: (p: Payload) => Promise<unknown>) {
  try {
    if (!quoteSnapshotEnvironmentMatches()) throw new CrmError("Quote service unavailable", 503);
    const { supportPayload } = await import("../support/auth");
    const p = await supportPayload();
    if (!(await quoteSnapshotReleased(p))) throw new CrmError("Quote service unavailable", 503);
    // A finance-mode quote or amendment must never enter through a less restricted legacy route.
    if (
      process.env.HUA_FINANCE_STORAGE_RUN_ID !== undefined ||
      process.env.HUA_FINANCE_SOURCE !== undefined ||
      process.env.HUA_FINANCE_PURPOSE !== undefined
    ) {
      const { financeStorage } = await import("../finance/storage");
      await financeStorage(p, true, async () => undefined);
    }
    if (request.method === "POST") {
      const { checkOrigin } = await import("../content/auth");
      checkOrigin(request);
      if (new URL(request.url).search) throw new ContentError("Invalid query");
    }
    return Response.json(await handle(p), { headers });
  } catch (error) {
    const status = error instanceof CrmError || error instanceof ContentError ? error.status : 503;
    const unknown = error instanceof CrmError && "outcome" in error && error.outcome === "unknown";
    return Response.json(
      { error: "Quote request could not be completed", ...(unknown && { outcome: "unknown" }) },
      { status, headers },
    );
  }
}

export function quoteHTTPQuery(url: string) {
  const params = new URL(url).searchParams;
  const resource = params.get("resource");
  if (resource !== "options" && resource !== "cost-options" && resource !== "review-checklist")
    throw new ContentError("Invalid resource");
  const fields: Record<string, number | string> = {};
  const numbers = ["expectedActorID", "caseID", "expectedCaseRevision"];
  const strings =
    resource === "review-checklist"
      ? ["expectedQuoteUpdatedAt"]
      : ["productKey", "actionCode", "currency", "unit", "city", "language", "startsAt", "endsAt"];
  if (resource === "review-checklist") numbers.push("quote");
  if (resource === "cost-options") {
    numbers.push("capabilityID");
    strings.push("fulfillment");
  }
  for (const [key, value] of params) {
    if (params.getAll(key).length !== 1) throw new ContentError("Repeated query field");
    if (key === "resource") continue;
    if (numbers.includes(key) && /^[1-9]\d*$/.test(value) && Number.isSafeInteger(Number(value)))
      fields[key] = Number(value);
    else if (strings.includes(key) && value) fields[key] = value;
    else throw new ContentError("Invalid query field");
  }
  if (Object.keys(fields).length !== numbers.length + strings.length)
    throw new ContentError("Incomplete query");
  return { resource, fields };
}
