import { supportPayload } from "@/server/support/auth";
import { checkOrigin, failure, limitedJSON } from "@/server/content/auth";
import { authenticateCrm } from "@/server/crm/access";
import { catalogVersionCommand } from "@/server/catalog/pricing";
import { catalogVersionRead } from "@/server/catalog/pricing-read";
import {
  catalogMaintenanceEnvironmentMatches,
  catalogMaintenanceWritesReleased,
  catalogMaintenanceUnavailableResponse,
} from "@/server/catalog/maintenance-release";
import { CrmError } from "@/lib/crm";

export const runtime = "nodejs";
const headers = { "Cache-Control": "no-store" };
const disabled = catalogMaintenanceUnavailableResponse;

async function catalogAuth(headers: Headers) {
  const p = await supportPayload();
  const user = await authenticateCrm(p, headers);
  return { p, user };
}

function routeFailure(error: unknown) {
  if (error instanceof CrmError)
    return Response.json({ error: error.message }, { status: error.status, headers });
  return failure(error);
}

function queryInput(request: Request) {
  const url = new URL(request.url);
  const allowed = new Set(["expectedActorID", "teamID", "kind", "page", "limit"]);
  for (const key of url.searchParams.keys())
    if (!allowed.has(key) || url.searchParams.getAll(key).length !== 1)
      throw new Error("Invalid catalog version query");
  const read = (key: string) => {
    const value = url.searchParams.get(key);
    if (!value || !/^\d+$/.test(value)) throw new Error("Invalid catalog version query");
    const number = Number(value);
    if (!Number.isSafeInteger(number)) throw new Error("Invalid catalog version query");
    return number;
  };
  const kind = url.searchParams.get("kind");
  if (kind !== "price" && kind !== "cost") throw new Error("Invalid catalog version query");
  return {
    expectedActorID: read("expectedActorID"),
    teamID: read("teamID"),
    kind,
    ...(url.searchParams.has("page") && { page: read("page") }),
    ...(url.searchParams.has("limit") && { limit: read("limit") }),
  };
}

export async function GET(request: Request) {
  try {
    const { p, user } = await catalogAuth(request.headers);
    const result = await catalogVersionRead(p, user, queryInput(request));
    return Response.json(result, { headers });
  } catch (error) {
    return routeFailure(error);
  }
}

export async function POST(request: Request) {
  try {
    if (!catalogMaintenanceEnvironmentMatches(process.env, process.env.DATABASE_URL ?? ""))
      return disabled();
    const p = await supportPayload();
    if (!(await catalogMaintenanceWritesReleased(p))) return disabled();
    checkOrigin(request);
    const input = await limitedJSON(request, 262144);
    const user = await authenticateCrm(p, request.headers);
    const result = await catalogVersionCommand(p, user, input);
    return Response.json(result, { headers });
  } catch (error) {
    return routeFailure(error);
  }
}
