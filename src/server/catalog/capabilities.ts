import { createHmac } from "node:crypto";
import type { Payload, CollectionSlug, TypedCollectionSelect, Where } from "payload";
import { isAdmin, isManager, relationID } from "../../cms/access";
import { capabilityWriteToken } from "../../cms/catalog-pricing/capabilities";
import { parseCapabilityCommand, type CapabilityReceipt } from "../../lib/capability-command";
import { capabilityFields, normalizeCapability } from "../../lib/provider-capabilities";
import type { CapabilityDefinition } from "../../lib/provider-capabilities";
import { CrmError } from "../../lib/crm";
import { currentActor, type CrmActor } from "../crm/access";
import { transactionSession } from "../db-types";
import { quoteV3Boundary } from "../business/quote-v3-transaction";
function fail(status: number): never {
  throw new CrmError("能力或请求不可用，请保留原请求核对", status);
}
const project = (row: object) =>
  normalizeCapability(
    Object.fromEntries(capabilityFields.map((key) => [key, Reflect.get(row, key)])),
  );
const identity = (d: CapabilityDefinition) =>
  JSON.stringify([d.team, d.subjectType, d.staff, d.provider, d.productKey, d.actionCode, d.city]);
export async function providerCapabilityCommand(
  p: Payload,
  user: CrmActor,
  input: unknown,
): Promise<CapabilityReceipt> {
  quoteV3Boundary(true);
  let i;
  try {
    i = parseCapabilityCommand(input);
  } catch {
    return fail(400);
  }
  if (user?.collection !== "staff") return fail(403);
  const transactionID = await p.db.beginTransaction({ isolationLevel: "read committed" });
  if (!transactionID) return fail(503);
  const req = { transactionID },
    write = { req, depth: 0, context: { capabilityWriteToken } };
  try {
    for (const lock of [726271, 726281, 726272])
      await transactionSession(p, transactionID).db.execute(
        `SELECT pg_advisory_xact_lock(${lock})`,
      );
    const actor = await currentActor(p, user, req);
    if (!isManager(actor) || actor.id !== i.expectedActorID) return fail(403);
    if (!isAdmin(actor) && relationID(actor.team) !== i.teamID) return fail(404);
    const one = async <T extends CollectionSlug>(
      collection: T,
      where: Where,
      select?: TypedCollectionSelect[T],
    ) => (await p.find({ collection, req, depth: 0, limit: 1, select, where })).docs[0];
    const scope = (id: number): Where => ({
      and: [{ id: { equals: id } }, { team: { equals: i.teamID } }],
    });
    const find = async (id: number) => (await one("provider-capabilities", scope(id))) ?? fail(404);
    const employee = (id: number) => one("staff", scope(id), { active: true, team: true });
    const references = async (d: CapabilityDefinition) => {
      const definitions = [d];
      if (d.backup) {
        const backup = project(await find(d.backup));
        if (
          backup.subjectType === d.subjectType &&
          (backup.staff ?? backup.provider) === (d.staff ?? d.provider)
        )
          return fail(409);
        definitions.push(backup);
      }
      let ready = false;
      for (const d of definitions) {
        const owner = await employee(d.owner);
        const subject =
          d.subjectType === "staff"
            ? await employee(d.staff!)
            : await one("providers", scope(d.provider!), { team: true, status: true });
        if (!owner || !subject) return fail(404);
        if (d === definitions[0])
          ready =
            owner.active === true &&
            ("active" in subject
              ? subject.active === true
              : ["verified", "contracted"].some(
                  (status) => "status" in subject && subject.status === status,
                ));
      }
      return ready;
    };
    const hash = (text: string) => createHmac("sha256", p.secret).update(text).digest("hex");
    const proof = (r: CapabilityReceipt) =>
      hash(
        "capability-result-v1:" + JSON.stringify([r.operationKey, r.id, r.revision, r.replayed]),
      );
    const key = `${actor.id}:${i.operationKey}`,
      inputDigest = hash("capability-input-v1:" + JSON.stringify(i)),
      epoch = hash("capability-epoch-v1");
    const prior = await one("capability-operations", { key: { equals: key } });
    const target = prior ? Number(relationID(prior.capability)) : i.id;
    const before = target ? await find(target) : undefined;
    const current = before ? project(before) : i.definition!;
    const ready = await references(current);
    if (prior) {
      if (prior.inputDigest !== inputDigest || prior.epoch !== epoch) return fail(409);
      const r = prior.result as CapabilityReceipt;
      if (
        !r ||
        Array.isArray(r) ||
        Object.keys(r).sort().join() !== "id,operationKey,replayed,revision" ||
        r.operationKey !== i.operationKey ||
        r.id !== target ||
        r.replayed !== false ||
        !Number.isSafeInteger(r.revision) ||
        r.revision < 1 ||
        prior.resultDigest !== proof(r) ||
        relationID(prior.actor) !== actor.id ||
        relationID(prior.team) !== i.teamID ||
        prior.action !== i.action
      )
        return fail(503);
      await p.db.commitTransaction(transactionID);
      return { operationKey: r.operationKey, id: r.id, revision: r.revision, replayed: true };
    }
    if (
      (before?.revision ?? 0) !== i.expectedRevision ||
      i.expectedRevision === Number.MAX_SAFE_INTEGER
    )
      return fail(409);
    let next = i.definition ?? current;
    if (i.action === "revise") {
      if (identity(next) !== identity(current)) return fail(409);
      await references(next);
    }
    if (i.action === "verify") {
      if (current.reviewState !== "draft" || !ready) return fail(409);
      if (current.subjectType === "staff" && current.staff === actor.id) return fail(403);
      const now = new Date().toISOString();
      if ([current.validUntil, current.reviewDueAt].some((date) => !date || date <= now))
        return fail(409);
      try {
        next = normalizeCapability({
          ...current,
          reviewState: "verified",
          accepting: "open",
          checkedBy: actor.id,
          checkedAt: now,
        });
      } catch {
        return fail(409);
      }
    }
    if (i.action === "reject") {
      if (current.reviewState !== "draft") return fail(409);
      next = { ...current, reviewState: "rejected", accepting: "paused" };
    }
    if (i.action === "pause") {
      if (current.accepting !== "open") return fail(409);
      next = { ...current, accepting: "paused" };
    }
    const revision = i.expectedRevision + 1,
      data = { ...next, revision };
    const saved = before
      ? await p.update({ collection: "provider-capabilities", id: before.id, data, ...write })
      : await p.create({ collection: "provider-capabilities", data, ...write });
    const result = { operationKey: i.operationKey, id: saved.id, revision, replayed: false };
    const resultDigest = proof(result);
    await p.create({
      collection: "audit-events",
      ...write,
      data: {
        entity: "provider-capabilities",
        recordId: String(saved.id),
        actor: actor.id,
        action: `capability:${i.action}`,
        fields: Object.keys(next).join(","),
        before: before ? { ...current, revision: before.revision } : null,
        after: { ...next, revision, reason: i.reason },
      },
    });
    const receipt = await p.create({
      collection: "capability-operations",
      ...write,
      data: {
        key,
        actor: actor.id,
        team: i.teamID,
        capability: saved.id,
        operationKey: i.operationKey,
        action: i.action,
        inputDigest,
        epoch,
        result: { ...result },
        resultDigest,
      },
    });
    await p.db.commitTransaction(transactionID);
    const committed = await p.findByID({
      collection: "capability-operations",
      id: receipt.id,
      depth: 0,
      disableErrors: true,
    });
    if (
      !committed ||
      committed.inputDigest !== inputDigest ||
      committed.resultDigest !== resultDigest
    )
      return fail(503);
    return result;
  } catch (error) {
    await p.db.rollbackTransaction(transactionID);
    if (error instanceof CrmError) throw error;
    return fail(503);
  }
}
