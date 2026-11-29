import type { Payload } from "payload";
import { CrmError } from "../../lib/crm";
import { followupOverviewInput, type FollowupOverviewQuery } from "../../lib/crm-followup-query";
import {
  summarizeFollowups,
  type FollowupSummary,
  type FollowupClientPage,
  type FollowupClientDetail,
} from "../../lib/crm-followup-overview";
import {
  overviewInput,
  type OverviewQuery,
  type OverviewPage,
  type ClientRow,
  type OverviewDetail,
} from "../../lib/crm-overview";
import type { CrmActor } from "./access";
import { crmOverviewWithinTransaction } from "./overview";
import { clientFollowupSummaries } from "./followup-summary";
import { followupReadTransaction, followupListWithinTransaction } from "./followup-read";
function legacy(i: FollowupOverviewQuery): OverviewQuery {
  const out: Record<string, unknown> = {
    ...i,
    action: i.action === "followupClientDetail" ? "overview" : "overviewList",
  };
  delete out.followupState;
  delete out.taskPage;
  delete out.taskLimit;
  return overviewInput(out);
}
const empty = (asOf: string) => summarizeFollowups([], asOf);
function matches(summary: FollowupSummary, state: FollowupOverviewQuery["followupState"]) {
  return state === undefined || (state === "none" ? summary.pending === 0 : summary[state] > 0);
}
export async function followupClientList(
  p: Payload,
  user: CrmActor,
  raw: unknown,
  clock = Date.now,
): Promise<FollowupClientPage> {
  const input = followupOverviewInput(raw);
  if (input.action !== "followupClientList") throw new CrmError("请选择客户列表查询");
  return followupReadTransaction(p, user, async (actor, req) => {
    const asOf = new Date(clock()).toISOString();
    const summary = await clientFollowupSummaries(p, actor, req, asOf, legacy(input));
    let ids: number[] | undefined;
    if (input.followupState) {
      ids = Array.from(summary)
        .filter(([, s]) => matches(s, input.followupState))
        .map(([id]) => id);
    }
    const base = (await crmOverviewWithinTransaction(
      p,
      actor,
      legacy(input),
      req,
      asOf,
      ids,
    )) as OverviewPage<ClientRow>;
    return {
      ...base,
      items: base.items.map((c) => ({ ...c, followupSummary: summary.get(c.id) ?? empty(asOf) })),
    };
  });
}
export async function followupClientDetail(
  p: Payload,
  user: CrmActor,
  raw: unknown,
  clock = Date.now,
): Promise<FollowupClientDetail> {
  const input = followupOverviewInput(raw);
  if (input.action !== "followupClientDetail") throw new CrmError("请选择客户详情查询");
  return followupReadTransaction(p, user, async (actor, req) => {
    const asOf = new Date(clock()).toISOString();
    const base = (await crmOverviewWithinTransaction(
      p,
      actor,
      legacy(input),
      req,
      asOf,
    )) as OverviewDetail;
    const summary = await clientFollowupSummaries(p, actor, req, asOf, undefined, base.client.id);
    const followups = await followupListWithinTransaction(
      p,
      actor,
      { kind: "client", id: base.client.id },
      req,
      asOf,
      input.taskPage,
      input.taskLimit,
    );
    return {
      ...base,
      asOf,
      followupSummary: summary.get(base.client.id) ?? empty(asOf),
      followups,
    };
  });
}
