import { followupAssignmentQueue } from "@/server/crm/followup-assignment-queue";
import { followupClientList, followupClientDetail } from "@/server/crm/followup-overview";
import { readPrimaryFollowup } from "@/server/crm/followup-compat";
import {
  preflightFollowupImport,
  importLegacyFollowups,
  undoLegacyFollowupImport,
} from "@/server/crm/followup-import";
import { followupActions, parseFollowupCommand, parseFollowupQuery } from "@/lib/crm-followups";
import { executeFollowup } from "@/server/crm/followups";
import { followupList, followupEvents } from "@/server/crm/followup-read";
import { supportPayload } from "@/server/support/auth";
import { checkOrigin, limitedJSON } from "@/server/content/auth";
import { CrmError, parseCrmAction } from "@/lib/crm";
import { authenticateCrm } from "@/server/crm/access";
import { crmRead } from "@/server/crm/read";
import { crmAction } from "@/server/crm/service";
import { crmFailure, crmHeaders, crmQuery } from "@/server/crm/http";
export const runtime = "nodejs";
export async function GET(req: Request) {
  try {
    const input = crmQuery(req.url),
      p = await supportPayload();
    const actor = await authenticateCrm(p, req.headers);
    const q = ["followupList", "followupEvents"].includes(String(input.action))
      ? parseFollowupQuery(req.url)
      : undefined;
    const result =
      input.action === "followupAssignmentQueue"
        ? await followupAssignmentQueue(p, actor, Number(input.page), Number(input.limit))
        : input.action === "followupClientList"
          ? await followupClientList(p, actor, input)
          : input.action === "followupClientDetail"
            ? await followupClientDetail(p, actor, input)
            : input.action === "preflightFollowupImport"
              ? await preflightFollowupImport(p, actor, input)
              : input.action === "primaryFollowup" && "id" in input
                ? await readPrimaryFollowup(p, actor, Number(input.id))
                : q
                  ? q.action === "followupEvents"
                    ? await followupEvents(p, actor, q.context, q.taskID!, q.page, q.limit)
                    : await followupList(p, actor, q.context, q.page, q.limit)
                  : await crmRead(p, actor, input);
    return Response.json(result, {
      headers: crmHeaders,
    });
  } catch (e) {
    return crmFailure(e);
  }
}
export async function POST(req: Request) {
  try {
    checkOrigin(req);
    const raw = await limitedJSON(req, 16384);
    const followup =
      raw &&
      typeof raw === "object" &&
      "action" in raw &&
      followupActions.some((a) => a === raw.action);
    const importing =
      raw &&
      typeof raw === "object" &&
      "action" in raw &&
      ["importLegacyFollowups", "undoLegacyFollowupImport"].includes(String(raw.action));
    const input = importing ? raw : followup ? parseFollowupCommand(raw) : parseCrmAction(raw),
      p = await supportPayload();
    const actor = await authenticateCrm(p, req.headers);
    const expectedActor = req.headers.get("x-crm-actor-id");
    if (
      expectedActor !== null &&
      (!/^[1-9]\d*$/.test(expectedActor) || expectedActor !== String(actor.id))
    )
      throw new CrmError("员工身份已变化，请返回原员工账号核实原操作", 403);
    return Response.json(
      importing
        ? raw.action === "importLegacyFollowups"
          ? await importLegacyFollowups(p, actor, raw)
          : await undoLegacyFollowupImport(p, actor, raw)
        : followup
          ? await executeFollowup(p, actor, input)
          : await crmAction(p, actor, input),
      {
        headers: crmHeaders,
      },
    );
  } catch (e) {
    return crmFailure(e);
  }
}
