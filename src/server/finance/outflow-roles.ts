import { isDeepStrictEqual as same } from "node:util";
import type { OutflowCommand } from "../../lib/finance/types";
import type { DeliveryContext } from "../delivery/resource-transaction";
import type { SignedOutflow } from "./outflow-history";
import { financePersonID } from "./identity";
import { fail } from "./receipts";

type Role = "customer" | "apply" | "approve" | "execute" | "verify";
const roles: Record<OutflowCommand["action"], Role> = {
  "request-refund": "customer",
  "agree-refund": "customer",
  "request-refund-for-case": "apply",
  "propose-refund": "apply",
  "approve-refund": "approve",
  "reject-refund": "approve",
  "record-service-evidence": "apply",
  "propose-payable": "apply",
  "approve-payable": "approve",
  "adjust-payable": "apply",
  "dispute-payable": "apply",
  "resolve-dispute": "approve",
  "propose-settlement": "apply",
  "approve-settlement": "approve",
  "start-outflow": "execute",
  "record-outflow": "execute",
  "mark-outflow-unknown": "execute",
  "cancel-outflow": "execute",
  "fail-outflow": "verify",
  "verify-outflow": "verify",
  "record-remittance-return": "execute",
  "verify-remittance-return": "verify",
  "request-outflow-reversal": "apply",
  "review-outflow-reversal": "approve",
};

// Resolve the entire signed object, never a caller-supplied previous actor or just the last login.
export function outflowChain(rows: SignedOutflow[], cmd: OutflowCommand, termsID: number) {
  if (cmd.objectID === null) return [];
  const chain = rows.filter((r) => r.objectID === cmd.objectID);
  const last = chain.at(-1)?.facts.header;
  if (
    !last ||
    chain.some(
      (r) => r.facts.header.terms_id !== termsID || r.facts.header.object_key !== last.object_key,
    ) ||
    rows.some((r) => r.facts.header.object_key === last.object_key && r.objectID !== cmd.objectID)
  )
    return fail(404);
  const prior = chain.map((r) => r.cmd);
  if (
    "aftercareKey" in cmd &&
    !prior.some((c) => "aftercareKey" in c && c.aftercareKey === cmd.aftercareKey)
  )
    return fail(404);
  if (
    "beneficiaryRef" in cmd &&
    !prior.some(
      (c) =>
        "beneficiaryRef" in c &&
        c.beneficiaryRef === cmd.beneficiaryRef &&
        ("basis" in cmd
          ? "basis" in c && same(c.basis, cmd.basis)
          : "entries" in c && same(c.entries, cmd.entries)),
    )
  )
    return fail(404);
  if ("hold" in cmd) {
    const h = cmd.hold;
    const approval = chain.find((r) => r.event === h.approvalID)?.cmd;
    if (h.kind === "refund") {
      if (
        approval?.action !== "approve-refund" ||
        !approval.entries.some(
          (e) =>
            e.allocationKey === h.allocationKey &&
            e.paymentKey === h.paymentKey &&
            e.destinationRef === h.destinationRef &&
            e.currency === h.currency &&
            e.amountMinor === h.amountMinor,
        )
      )
        return fail(404);
    } else if (
      approval?.action !== "approve-settlement" ||
      approval.beneficiaryRef !== h.beneficiaryRef ||
      approval.destinationRef !== h.destinationRef ||
      !same(approval.entries, h.entries)
    )
      return fail(404);
    if (
      "attemptKey" in cmd &&
      cmd.action !== "start-outflow" &&
      !chain.some(
        (r) =>
          r.cmd.action === "start-outflow" &&
          r.cmd.attemptKey === cmd.attemptKey &&
          same(r.cmd.hold, h),
      )
    )
      return fail(404);
    if (
      cmd.action === "verify-outflow" &&
      !chain.some(
        (r) =>
          r.cmd.action === "record-outflow" &&
          r.cmd.attemptKey === cmd.attemptKey &&
          r.input === cmd.recordDigest &&
          same(r.cmd.hold, h),
      )
    )
      return fail(404);
  }
  if ("originalEventID" in cmd && !chain.some((r) => r.event === cmd.originalEventID))
    return fail(404);
  if (
    cmd.action === "verify-remittance-return" &&
    !chain.some(
      (r) =>
        r.cmd.action === "record-remittance-return" &&
        r.input === cmd.recordDigest &&
        r.cmd.originalEventID === cmd.originalEventID &&
        r.cmd.allocationKey === cmd.allocationKey,
    )
  )
    return fail(404);
  if (
    cmd.action === "review-outflow-reversal" &&
    !chain.some(
      (r) =>
        r.cmd.action === "request-outflow-reversal" &&
        r.input === cmd.requestDigest &&
        r.cmd.originalEventID === cmd.originalEventID &&
        r.cmd.sourceKey === cmd.sourceKey,
    )
  )
    return fail(404);
  if (cmd.action === "resolve-dispute" && !prior.some((c) => c.action === "dispute-payable"))
    return fail(404);
  return chain;
}

export async function independentOutflowRole(
  ctx: DeliveryContext,
  cmd: OutflowCommand,
  chain: SignedOutflow[],
) {
  if (!("expectedActorID" in cmd)) return;
  return independentAction(ctx, cmd.expectedActorID, cmd.action, chain);
}

export async function independentAction(
  ctx: DeliveryContext,
  actorID: number,
  name: OutflowCommand["action"],
  chain: SignedOutflow[],
) {
  const action = roles[name];
  const incompatible: Record<Role, Role[]> = {
    customer: [],
    apply: ["approve", "verify"],
    approve: ["apply", "execute"],
    execute: ["approve", "verify"],
    verify: ["apply", "execute"],
  };
  const people = new Set<number>();
  for (const { cmd: prior } of chain) {
    if ("expectedActorID" in prior && incompatible[action].includes(roles[prior.action]))
      people.add(prior.expectedActorID);
  }
  const person = await financePersonID(ctx, actorID);
  for (const id of people) if (person === (await financePersonID(ctx, id))) return fail(403);
}
