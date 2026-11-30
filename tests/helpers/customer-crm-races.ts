import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import type { Payload } from "payload";
import type { PostgresAdapter } from "@payloadcms/db-postgres";
import type { Staff } from "../../payload-types";
import type { StaffAccessActor } from "../../src/lib/customer-access";
import { businessCase, businessCustomer, businessGrant } from "./customer-business-fixture";
import { crmAssociation } from "./customer-crm-cases";
import { crmAction } from "../../src/server/crm/service";
import { accessTransaction } from "../../src/server/customer/access-transaction";
import { executeGrantWithinTransaction } from "../../src/server/customer/access-command";
function barrier() {
  let enter!: () => void, resume!: () => void;
  const ready = new Promise<void>((r) => (enter = r)),
    gate = new Promise<void>((r) => (resume = r));
  return { enter, resume, ready, gate };
}
export async function customerCrmRaces(p: Payload, admin: Staff, identity: StaffAccessActor) {
  const pool = (p.db as unknown as PostgresAdapter).pool;
  const actor = { ...admin, collection: "staff" as const };
  const wait281 = async () => {
    const deadline = Date.now() + 10000;
    while (
      !(
        await pool.query(
          "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=726281 AND NOT granted AND database=(SELECT oid FROM pg_database WHERE datname=current_database())",
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < deadline, "grant/unlink must genuinely contend on281");
      await new Promise((r) => setTimeout(r, 10));
    }
  };
  for (const first of ["unlink", "grant"] as const) {
    const f = await businessCase(p, admin),
      customer = await businessCustomer(p),
      a = await crmAssociation(p, admin, f.inquiry.id);
    const view = await businessGrant(p, admin, customer.account.id, "inquiry", f.inquiry.id);
    const command = {
      action: "grant",
      operationKey: randomUUID(),
      expectedActorID: admin.id,
      customerID: customer.account.id,
      target: { kind: "inquiry", id: f.inquiry.id },
      capability: "view",
      expected: { view: 1, confirm: 0 },
      origin: { kind: "crm-link", linkID: a.command.linkID, linkRevision: a.linked.revision },
      evidence: "Fictional exact CRM grant race",
      reason: "Fictional concurrent CRM source",
    };
    const gate = barrier();
    if (first === "unlink") {
      const paused = new Proxy(p, {
        get(target, key) {
          if (key !== "create") return Reflect.get(target, key);
          return async (args: Parameters<Payload["create"]>[0]) => {
            if (
              args.collection === "crm-operations" &&
              (args.data as { operationKey?: string }).operationKey === a.command.operationKey
            ) {
              gate.enter();
              await gate.gate;
            }
            return p.create(args);
          };
        },
      });
      const unlink = crmAction(paused, actor, a.command);
      await gate.ready;
      const grant = accessTransaction(p, "write", (req) =>
        executeGrantWithinTransaction(p, identity, command, req),
      );
      const settled = grant.then(
        (value) => ({ value, error: null }),
        (error: unknown) => ({ value: null, error }),
      );
      try {
        await wait281();
      } finally {
        gate.resume();
      }
      await unlink;
      assert.equal(((await settled).error as { status: number }).status, 404);
      assert.equal(
        (await p.findByID({ collection: "customer-business-grants", id: view.grant.id })).revision,
        1,
      );
    } else {
      const grant = accessTransaction(p, "write", async (req) => {
        const r = await executeGrantWithinTransaction(p, identity, command, req);
        gate.enter();
        await gate.gate;
        return r;
      });
      await gate.ready;
      const rr = new Proxy(p, {
        get(target, key) {
          if (key !== "db") return Reflect.get(target, key);
          return new Proxy(p.db, {
            get(db, k) {
              if (k === "beginTransaction")
                return () => p.db.beginTransaction({ isolationLevel: "repeatable read" });
              return Reflect.get(db, k);
            },
          });
        },
      });
      const unlink = crmAction(rr, actor, a.command);
      try {
        await wait281();
      } finally {
        gate.resume();
      }
      await grant;
      assert.equal((await unlink).remainingIndependentAccess, true);
      assert.equal(
        (await p.findByID({ collection: "customer-business-grants", id: view.grant.id })).revision,
        3,
      );
    }
    const sources = (
      await p.find({
        collection: "customer-grant-sources",
        where: { grant: { equals: view.grant.id } },
        pagination: false,
      })
    ).docs;
    assert.equal(sources.filter((s) => s.kind === "crm-link" && !s.revokedAt).length, 0);
    assert.equal(sources.filter((s) => s.kind === "independent" && !s.revokedAt).length, 1);
  }
  console.log(
    "PASS D2a actual PG: unlink-first blocks queued CRM grant; grant-first is included in unlink under repeatable-read defaults",
  );
}
