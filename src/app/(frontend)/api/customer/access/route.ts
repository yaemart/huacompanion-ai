import { supportPayload } from "@/server/support/auth";
import { authenticateAccessStaff } from "@/server/customer/access-auth";
import { checkOrigin, limitedJSON, failure } from "@/server/content/auth";
import { customerBusinessError } from "@/server/customer/business-projection";
import { CrmError } from "@/lib/crm";
import { parseAccessPage } from "@/lib/customer-access";
import { parseAccessCommand } from "@/server/customer/access-input";
import { customerGrantAction } from "@/server/customer/access-command";
import { applyCustomerCutover } from "@/server/customer/access-cutover";
import { previewCustomerCutover } from "@/server/customer/access-preview";
import {
  previewImportedRevoke,
  previewImportedSource,
  revokeImportedAccess,
} from "@/server/customer/access-imported";
import {
  readStaffInquiryContext,
  readStaffAccess,
  resolveAccessCustomer,
} from "@/server/customer/access-staff";
export const runtime = "nodejs";
const response = (data: unknown) =>
  Response.json(data, { headers: { "Cache-Control": "no-store" } });
const reject = (cause: unknown) => {
  const error = customerBusinessError(cause);
  if (error.status === 404) error.message = "业务不可用";
  return failure(error);
};
const id = (value: string | null) => {
  if (!value || !/^[1-9][0-9]*$/.test(value) || Number(value) > 2147483647)
    throw new CrmError("编号无效", 400);
  return Number(value);
};
export async function GET(req: Request) {
  try {
    const p = await supportPayload(),
      actor = await authenticateAccessStaff(p, req.headers);
    const query = new URL(req.url).searchParams,
      resource = query.get("resource");
    if (resource === "inquiry-context") {
      const fields = ["resource", "inquiryID", "expectedActorID"];
      if (
        [...query.keys()].length !== fields.length ||
        fields.some((key) => query.getAll(key).length !== 1)
      )
        throw new CrmError("查询格式无效", 400);
      if (id(query.get("expectedActorID")) !== actor.id) throw new CrmError("发起身份已变化", 403);
      return response(await readStaffInquiryContext(p, actor, id(query.get("inquiryID"))));
    }
    const names =
      resource === "grants"
        ? ["targetKind", "targetID", "page", "limit"]
        : resource === "cutover-preview"
          ? []
          : resource === "imported-link-preview"
            ? query.has("sourceID")
              ? ["sourceID", "targetKind", "targetID"]
              : ["legacyLinkID"]
            : null;
    if (
      !names ||
      [...query.keys()].some(
        (k) =>
          !["resource", "customerID", "expectedActorID", ...names].includes(k) ||
          query.getAll(k).length !== 1,
      )
    )
      throw new CrmError("查询格式无效", 400);
    if (query.has("expectedActorID") && id(query.get("expectedActorID")) !== actor.id)
      throw new CrmError("发起身份已变化", 403);
    const customerID = id(query.get("customerID"));
    if (resource === "cutover-preview")
      return response(await previewCustomerCutover(p, actor, customerID));
    if (resource === "imported-link-preview") {
      if (!query.has("sourceID"))
        return response(
          await previewImportedRevoke(p, actor, customerID, id(query.get("legacyLinkID"))),
        );
      const kind = query.get("targetKind");
      if (kind !== "inquiry" && kind !== "service-case") throw new CrmError("对象无效", 400);
      return response(
        await previewImportedSource(
          p,
          actor,
          customerID,
          { kind, id: id(query.get("targetID")) },
          id(query.get("sourceID")),
        ),
      );
    }
    const kind = query.get("targetKind");
    if (kind !== "inquiry" && kind !== "service-case") throw new CrmError("对象无效", 400);
    const page = parseAccessPage(
      new URLSearchParams([...query].filter(([k]) => ["page", "limit"].includes(k))),
    );
    return response(
      await readStaffAccess(p, actor, customerID, { kind, id: id(query.get("targetID")) }, page),
    );
  } catch (e) {
    return reject(e);
  }
}
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    if (new URL(req.url).search) throw new CrmError("查询格式无效", 400);
    const raw = await limitedJSON(req, 16384);
    const p = await supportPayload(),
      actor = await authenticateAccessStaff(p, req.headers);
    if (
      raw &&
      typeof raw === "object" &&
      !Array.isArray(raw) &&
      "action" in raw &&
      raw.action === "resolve-account"
    ) {
      const d = raw as Record<string, unknown>;
      if (Object.keys(d).sort().join() !== "action,email,expectedActorID,target")
        throw new CrmError("核验请求无效", 400);
      if (d.expectedActorID !== actor.id) throw new CrmError("发起身份已变化", 403);
      return response(
        await resolveAccessCustomer(
          p,
          actor,
          d.target as Parameters<typeof resolveAccessCustomer>[2],
          d.email as string,
        ),
      );
    }
    const command = parseAccessCommand(raw);
    if (command.expectedActorID !== actor.id) throw new CrmError("发起身份已变化", 403);
    return response(
      await (command.action === "apply-cutover"
        ? applyCustomerCutover(p, actor, command)
        : command.action === "revoke-imported-link"
          ? revokeImportedAccess(p, actor, command)
          : customerGrantAction(p, actor, command)),
    );
  } catch (e) {
    return reject(e);
  }
}
