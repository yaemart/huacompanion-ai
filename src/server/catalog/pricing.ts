import { createHmac } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import type { Payload, CollectionSlug, TypedCollectionSelect, Where } from "payload";
import { isAdmin, isManager, relationID } from "../../cms/access";
import { versionStorageToken } from "../../cms/catalog-pricing/versions";
import { parseCatalogIntent, type VersionReceipt } from "../../lib/catalog-version-command";
import { nextVersionState, type VersionDraft, type VersionKind } from "../../lib/catalog-pricing";
import { normalizeVersionRecord } from "../../lib/catalog-version-storage";
import { CrmError } from "../../lib/crm";
import { capabilityFields, normalizeCapability } from "../../lib/provider-capabilities";
import { currentActor, currentNativeActor, type CrmActor } from "../crm/access";
import { transactionSession } from "../db-types";
import { quoteV3Boundary } from "../business/quote-v3-transaction";
function fail(status: number): never {
  throw new CrmError("版本或请求不可用，请保留原请求核对", status);
}
function stored(kind: VersionKind, row: Record<string, unknown>) {
  try {
    const result = normalizeVersionRecord(kind, row, "read");
    if (Object.entries(result).some(([key, value]) => !isDeepStrictEqual(row[key], value)))
      return fail(503);
    return result;
  } catch {
    return fail(503);
  }
}
export async function catalogVersionCommand(
  p: Payload,
  user: CrmActor,
  input: unknown,
): Promise<VersionReceipt> {
  quoteV3Boundary(true);
  let intent;
  try {
    intent = parseCatalogIntent(input);
  } catch {
    return fail(400);
  }
  if (user?.collection !== "staff") return fail(403);
  const { teamID, command: c } = intent;
  let transactionID: string | number | null = null;
  try {
    transactionID = await p.db.beginTransaction({ isolationLevel: "read committed" });
    if (!transactionID) return fail(503);
    const req = { transactionID },
      write = { req, depth: 0, context: { versionStorageToken } };
    for (const lock of [726271, 726281, 726272])
      await transactionSession(p, transactionID).db.execute(
        `SELECT pg_advisory_xact_lock(${lock})`,
      );
    const actor = await (
      c.action === "retire" || c.action === "approve" ? currentNativeActor : currentActor
    )(p, user, req);
    if (!isManager(actor) || actor.id !== intent.expectedActorID) return fail(403);
    if (!isAdmin(actor) && relationID(actor.team) !== teamID) return fail(404);
    const one = async <T extends CollectionSlug>(
      collection: T,
      where: Where,
      select?: TypedCollectionSelect[T],
      sort = "id",
    ) => (await p.find({ collection, req, depth: 0, limit: 1, select, where, sort })).docs[0];
    const scope = (id: number): Where => ({
      and: [{ id: { equals: id } }, { team: { equals: teamID } }],
    });
    const references = async (d: VersionDraft, strict = false) => {
      if (d.kind !== "cost") return;
      if (
        d.subjectType &&
        d.subjectID &&
        !(await one(d.subjectType === "staff" ? "staff" : "providers", scope(d.subjectID), {
          team: true,
        }))
      )
        return fail(404);
      if (d.capabilityID) {
        const cap = await one("provider-capabilities", scope(d.capabilityID), {
          team: true,
          productKey: true,
          actionCode: true,
          subjectType: true,
          staff: true,
          provider: true,
        });
        if (!cap) return fail(404);
        if (
          strict &&
          (cap.productKey !== d.productKey ||
            cap.actionCode !== d.actionCode ||
            cap.subjectType !== d.subjectType ||
            relationID(cap.staff ?? cap.provider) !== d.subjectID)
        )
          return fail(409);
      }
    };
    const group = (d: VersionDraft, scenario = true): Where => {
      const keys = ["productKey", "actionCode", "currency", "unit"];
      if (scenario && d.kind === "cost") keys.push("scenarioKey");
      return {
        and: [
          { team: { equals: teamID } },
          ...keys.map((key) => ({ [key]: { equals: Reflect.get(d, key) } })),
        ],
      };
    };
    const approvalEvidence = async (d: VersionDraft) => {
      const start = Date.parse(d.validFrom!),
        end = Date.parse(d.validUntil!),
        now = Date.now();
      if (!Number.isFinite(start) || !Number.isFinite(end) || start >= end) return fail(409);
      const overlapping = await one(collection, {
        and: [
          group(d),
          { state: { equals: "effective" } },
          { validFrom: { less_than: d.validUntil! } },
          { validUntil: { greater_than: d.validFrom! } },
        ],
      });
      if (overlapping) return fail(409);
      const candidates = await p.find({
        collection: "provider-capabilities",
        req,
        depth: 0,
        limit: 1000,
        where: {
          and: [
            { team: { equals: teamID } },
            { productKey: { equals: d.productKey } },
            { actionCode: { equals: d.actionCode } },
            { city: { equals: "shanghai" } },
            { reviewState: { equals: "verified" } },
            { accepting: { equals: "open" } },
            { validFrom: { less_than: d.validUntil! } },
            { validUntil: { greater_than: d.validFrom! } },
            { reviewDueAt: { greater_than: d.validFrom! } },
          ],
        },
        select: Object.fromEntries(capabilityFields.map((field) => [field, true])),
      });
      let matched = false;
      for (const candidate of candidates.docs) {
        if (d.kind === "cost" && d.capabilityID && candidate.id !== d.capabilityID) continue;
        let capability;
        try {
          capability = normalizeCapability(
            Object.fromEntries(capabilityFields.map((field) => [field, candidate[field]])),
          );
        } catch {
          continue;
        }
        const checkedAt = capability.checkedAt ? Date.parse(capability.checkedAt) : NaN,
          validFrom = capability.validFrom ? Date.parse(capability.validFrom) : NaN,
          validUntil = capability.validUntil ? Date.parse(capability.validUntil) : NaN,
          reviewDueAt = capability.reviewDueAt ? Date.parse(capability.reviewDueAt) : NaN;
        if (
          capability.team !== teamID ||
          capability.productKey !== d.productKey ||
          capability.actionCode !== d.actionCode ||
          !capability.qualificationBasis?.trim() ||
          !capability.checkedBy ||
          !Number.isFinite(checkedAt) ||
          checkedAt > now ||
          !Number.isFinite(validFrom) ||
          !Number.isFinite(validUntil) ||
          !Number.isFinite(reviewDueAt) ||
          validFrom >= end ||
          validUntil <= start ||
          reviewDueAt <= now ||
          reviewDueAt <= start
        )
          continue;
        const owner = await one("staff", scope(capability.owner), { active: true });
        const reviewer = await one("staff", scope(capability.checkedBy), { active: true });
        const subject =
          capability.subjectType === "staff"
            ? await one("staff", scope(capability.staff!), { active: true })
            : await one("providers", scope(capability.provider!), { status: true });
        const subjectReady =
          capability.subjectType === "staff"
            ? !!subject && "active" in subject && subject.active === true
            : !!subject &&
              "status" in subject &&
              ["verified", "contracted"].includes(subject.status as string);
        if (owner?.active !== true || reviewer?.active !== true || !subjectReady) continue;
        if (
          d.kind === "cost" &&
          d.capabilityID &&
          (capability.subjectType !== d.subjectType ||
            (capability.staff ?? capability.provider) !== d.subjectID)
        )
          return fail(409);
        if (d.kind === "price" || (d.kind === "cost" && d.capabilityID === candidate.id))
          matched = true;
        if (matched) break;
      }
      if (d.kind === "price" && !matched) return fail(409);
      if (d.kind === "cost" && d.capabilityID && !matched) return fail(409);
    };
    const hash = (value: string) => createHmac("sha256", p.secret).update(value).digest("hex");
    const receiptKeys = ["operationKey", "kind", "id", "revision", "state", "replayed"] as const;
    const proof = (r: VersionReceipt) =>
      hash("catalog-result-v1:" + JSON.stringify(receiptKeys.map((key) => r[key])));
    const key = `${actor.id}:${c.operationKey}`,
      inputDigest = hash("catalog-input-v1:" + JSON.stringify(intent)),
      epoch = hash("catalog-epoch-v1");
    const prior = await one("catalog-version-events", { key: { equals: key } });
    if (prior && prior.kind !== "price" && prior.kind !== "cost") return fail(503);
    const kind = (prior?.kind ?? c.kind) as VersionKind;
    const collection = `catalog-${kind}-versions` as const;
    const target = prior ? Number(relationID(prior[kind])) : c.target;
    const row = target ? ((await one(collection, scope(target))) ?? fail(404)) : undefined;
    const before = row ? stored(kind, { ...row }) : undefined;
    await references(before?.definition ?? c.draft!);
    if (prior) {
      if (prior.inputDigest !== inputDigest || prior.epoch !== epoch) return fail(409);
      if (c.action === "retire" && (prior.kind !== c.kind || target !== c.target)) return fail(503);
      if (c.draft) await references(c.draft, true);
      const r = prior.result as VersionReceipt;
      if (
        !r ||
        Array.isArray(r) ||
        Object.keys(r).sort().join() !== "id,kind,operationKey,replayed,revision,state" ||
        r.id !== target ||
        r.kind !== c.kind ||
        r.operationKey !== c.operationKey ||
        r.replayed !== false ||
        !Number.isSafeInteger(r.revision) ||
        r.revision !== c.expectedRevision + 1 ||
        r.state !==
          (c.action === "retire"
            ? "retired"
            : c.action === "submit"
              ? "review"
              : c.action === "approve"
                ? "effective"
                : "draft") ||
        (c.action === "retire" &&
          (before?.state !== "retired" ||
            before.revision !== r.revision ||
            before.retireReason !== c.reason)) ||
        prior.resultDigest !== proof(r) ||
        relationID(prior.actor) !== actor.id ||
        relationID(prior.team) !== teamID ||
        prior.action !== c.action
      )
        return fail(503);
      await p.db.commitTransaction(transactionID);
      return { ...r, replayed: true };
    }
    if ((before?.revision ?? 0) !== c.expectedRevision) return fail(409);
    if (c.action === "reject" && before?.owner === actor.id) return fail(403);
    if (c.action === "approve" && before?.owner === actor.id) return fail(403);
    const d = c.draft ?? before!.definition;
    await references(d, c.action !== "reject" && c.action !== "retire");
    if (c.action === "approve") {
      if (
        !before ||
        before.state !== "review" ||
        !/(?:https?:\/\/\S+|(?:qualification|pricing|source|basis)\s*[=:]\s*[A-Za-z0-9][A-Za-z0-9._:/#-]*)/i.test(
          c.reason ?? "",
        )
      )
        return fail(409);
      await approvalEvidence(d);
    }
    if (d.kind === "cost" && d.scopeRevision && !["reject", "retire"].includes(c.action)) {
      const price = await one("catalog-price-versions", {
        ...group(d, false),
        scopeRevision: { equals: d.scopeRevision },
        state: { not_equals: "retired" },
      });
      if (!price) return fail(409);
      stored("price", { ...price });
    }
    const and: Where[] = [group(d, !!before)];
    if (before) and.push({ id: { not_equals: row!.id } }, { version: { equals: before.version } });
    const latest =
      c.action === "retire"
        ? undefined
        : await one(collection, { and }, { version: true }, "-version");
    if (before && c.action === "revise-draft" && latest) return fail(409);
    let data;
    try {
      data = normalizeVersionRecord(
        kind,
        {
          ...before,
          owner: before?.owner ?? actor.id,
          version: before?.version ?? (latest?.version ?? 0) + 1,
          revision: c.expectedRevision + 1,
          state: before ? nextVersionState(before.state, c.action) : "draft",
          definition: d,
          ...(c.action === "approve"
            ? { reviewedBy: actor.id, reviewedAt: new Date().toISOString(), reviewReason: c.reason }
            : {}),
          ...(c.action === "retire" ? { retireReason: c.reason } : {}),
        },
        before,
      );
    } catch {
      return fail(409);
    }
    const saved = row
      ? await p.update({ collection, id: row.id, data, ...write })
      : await p.create({ collection, data, ...write });
    const result: VersionReceipt = {
      operationKey: c.operationKey,
      kind,
      id: saved.id,
      revision: data.revision,
      state: data.state,
      replayed: false,
    };
    await p.create({
      collection: "audit-events",
      ...write,
      data: {
        entity: collection,
        recordId: String(saved.id),
        actor: actor.id,
        action: `catalog:${c.action}`,
        fields: Object.keys(data).join(","),
        before: before ?? null,
        after: { ...data, reason: c.reason },
      },
    });
    const evidence = {
      key,
      actor: actor.id,
      team: teamID,
      kind,
      action: c.action,
      operationKey: c.operationKey,
      price: kind === "price" ? saved.id : null,
      cost: kind === "cost" ? saved.id : null,
      inputDigest,
      epoch,
      resultDigest: proof(result),
      result: { ...result },
    };
    const receipt = await p.create({
      collection: "catalog-version-events",
      ...write,
      data: structuredClone(evidence),
    });
    await p.db.commitTransaction(transactionID);
    const committed = await p.findByID({
      collection: "catalog-version-events",
      id: receipt.id,
      depth: 0,
      disableErrors: true,
    });
    if (
      !committed ||
      Object.entries(evidence).some(
        ([field, value]) => !isDeepStrictEqual(Reflect.get(committed, field), value),
      )
    )
      return fail(503);
    return result;
  } catch (error) {
    if (transactionID) await p.db.rollbackTransaction(transactionID);
    if (error instanceof CrmError) throw error;
    return fail(503);
  }
}
