import { validOwner } from "../../cms/staff-guards";
import type { Payload } from "payload";
import { isOperator, relationID, type Staff } from "../../cms/access";
import { clientScope } from "./access";
import { inquiryFilter } from "./links";
import { followupReadTransaction } from "./followup-read";
import { chinaDay, type TodayItem } from "../../lib/staff-today";
/** Scope and review/assignment predicates precede the bounded page and count. */
export async function followupToday(p: Payload, user: Staff, now: number) {
  if (!isOperator(user)) return { items: [] as TodayItem[], hasMore: false };
  return followupReadTransaction(p, { ...user!, collection: "staff" }, async (actor, req) => {
    const inquiries = await p.find({
      collection: "inquiries",
      where: {
        and: [
          inquiryFilter(actor),
          { owner: { equals: actor.id } },
          { status: { not_equals: "closed" } },
          { coordinationStage: { not_equals: "closed" } },
        ],
      },
      select: { owner: true, team: true },
      pagination: false,
      depth: 0,
      req,
    });
    const clients = await p.find({
      collection: "crm-clients",
      where: {
        and: [
          clientScope(actor),
          { owner: { equals: actor.id } },
          { status: { equals: "active" } },
        ],
      },
      select: { owner: true, team: true },
      pagination: false,
      depth: 0,
      req,
    });
    const invalidInquiries = inquiries.docs
      .filter((q) => !validOwner(actor, q.team))
      .map((q) => q.id);
    const invalidClients = clients.docs.filter((c) => !validOwner(actor, c.team)).map((c) => c.id);
    const { end } = chinaDay(now);
    const result = await p.find({
      collection: "crm-followups",
      where: {
        and: [
          { state: { equals: "pending" } },
          {
            or: [
              { inquiry: { in: inquiries.docs.map((q) => q.id) } },
              { client: { in: clients.docs.map((c) => c.id) } },
            ],
          },
          {
            or: [
              { needsReview: { equals: true } },
              { inquiry: { in: invalidInquiries } },
              { client: { in: invalidClients } },
              { assignee: { not_equals: actor.id } },
              { assignee: { exists: false } },
              { dueAt: { less_than: end } },
            ],
          },
        ],
      },
      limit: 50,
      sort: ["dueAt", "id"],
      depth: 0,
      req,
    });
    return {
      hasMore: result.hasNextPage,
      items: result.docs.map((task) => ({
        id: `crm-followup:${task.id}`,
        title: task.title,
        createdAt: task.createdAt,
        ...(!task.needsReview &&
        relationID(task.assignee) === actor.id &&
        !(task.anchorKind === "inquiry" ? invalidInquiries : invalidClients).includes(
          Number(relationID(task.anchorKind === "inquiry" ? task.inquiry : task.client)),
        )
          ? { dueAt: task.dueAt }
          : {}),
        action: task.needsReview
          ? "核对主事项或附加事项"
          : relationID(task.assignee) !== actor.id ||
              (task.anchorKind === "inquiry" ? invalidInquiries : invalidClients).includes(
                Number(relationID(task.anchorKind === "inquiry" ? task.inquiry : task.client)),
              )
            ? "核对并分派跟进事项"
            : "查看并执行跟进事项",
        href:
          task.anchorKind === "inquiry"
            ? `/admin/collections/inquiries/${relationID(task.inquiry)}`
            : `/crm`,
      })),
    };
  });
}
