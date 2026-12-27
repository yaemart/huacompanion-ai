import { randomUUID } from "node:crypto";
import type pg from "pg";
import type { Payload } from "payload";
import { allocationFixture } from "./finance-allocate-fixture";
import {
  registerCapacity,
  reserveResources,
  confirmArrangement,
  startItem,
} from "../../src/server/delivery/resources";
import { staffDeliveryWorkspace } from "../../src/server/delivery/staff-workspace";
import { customerDeliveryWorkspace } from "../../src/server/delivery/amendment-confirm";
import { financeStorage } from "../../src/server/finance/storage";
import { paymentGate } from "../../src/server/delivery/payment-gate";
import { dbTime } from "../../src/server/delivery/capacity";

export async function gateFixture(
  p: Payload,
  db: pg.Client,
  mode: "extension" | "commission" | "split" | "deadline" | "waived" | "zero" = "split",
  scenario?: Parameters<typeof allocationFixture>[7],
) {
  const a = await allocationFixture(
    p,
    db,
    false,
    undefined,
    mode === "extension" ? "single" : "siblings",
    mode,
    undefined,
    scenario,
  );
  const { plan, f } = a;
  const { x, caseID, actor, principal } = f;
  const { team, other, at } = x.f;
  const manager = x.manager;
  await a.itemize();
  const itemID = Number(
    (
      await db.query("SELECT id FROM delivery_items WHERE service_case_id=$1 AND line_id=$2", [
        caseID,
        plan.lines[0].lineId,
      ])
    ).rows[0].id,
  );
  const base = {
    caseID,
    quoteID: plan.quoteID,
    quoteRevision: plan.quoteRevision,
    contractFingerprint: plan.contractFingerprint,
    itemID,
    lineId: plan.lines[0].lineId,
  };
  const expectedCaseRevision = await f.revision();
  const command = (expectedItemRevision: number, user = actor) => ({
    ...base,
    expectedCaseRevision,
    expectedItemRevision,
    expectedActorID: user.id,
    operationKey: randomUUID(),
    protocol: "delivery-resources-v1",
  });
  const execution = (revision: number) => ({
    ...command(revision),
    protocol: "delivery-execution-v1",
  });
  const staff = () => staffDeliveryWorkspace(p, manager, caseID);
  const customer = () => customerDeliveryWorkspace(p, principal, caseID);
  const start = () => startItem(p, actor, command(3));
  const book = async (duration = 3600000, holdMs?: number) => {
    await registerCapacity(p, manager, {
      protocol: "delivery-capacity-v1",
      teamID: team.id,
      expectedActorID: manager.id,
      operationKey: randomUUID(),
      subjectType: "staff",
      subjectID: other.id,
      capacity: 1,
      startsAt: at(-1),
      endsAt: at(26),
      evidence: "Verified local test",
      poolName: "Test schedule",
      requiredFor: [],
    });
    const time = Math.max(
      Date.now() + 6000,
      Date.parse(x.body.quote.lines[0].serviceWindow.startsAt),
    );
    const startsAt = new Date(time).toISOString();
    await reserveResources(p, manager, {
      ...command(1, manager),
      startsAt,
      endsAt: new Date(time + duration).toISOString(),
      expiresAt: holdMs ? new Date(Date.now() + holdMs).toISOString() : startsAt,
      location: "Private meeting location",
      customerConditions: "Bring ticket",
    });
    const result = await confirmArrangement(p, manager, {
      ...command(2, manager),
      source: "verified-roster",
      reference: "Fictional roster",
      validUntil: at(26),
      executor: other.name,
    });
    return {
      result,
      wait: () =>
        db.query(
          "SELECT pg_sleep(greatest(0,extract(epoch FROM $1::timestamptz-clock_timestamp())))",
          [startsAt],
        ),
    };
  };
  const read = () =>
    financeStorage(p, true, async (ctx) => paymentGate(ctx, base, await dbTime(ctx)));
  return { a, base, staff, customer, start, book, execution, read };
}
