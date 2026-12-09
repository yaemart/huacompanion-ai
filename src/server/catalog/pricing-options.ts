import type { Payload, CollectionSlug, TypedCollectionSelect, Where } from "payload";
import { isAdmin, isManager, relationID } from "../../cms/access";
import {
  parseCatalogVersionOptions,
  uniqueCatalogPriceOption,
} from "../../lib/catalog-version-options";
import {
  capabilityUsable,
  capabilityFields,
  normalizeCapability,
  type CapabilityCandidate,
} from "../../lib/provider-capabilities";
import { CrmError } from "../../lib/crm";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { transactionSession } from "../db-types";
import { quoteV3Boundary } from "../business/quote-v3-transaction";

function fail(status = 503): never {
  throw new CrmError("当前没有可用服务价格，请保留请求核对", status);
}

const projectCapability = (row: object) =>
  normalizeCapability(
    Object.fromEntries(capabilityFields.map((field) => [field, Reflect.get(row, field)])),
  );

export async function catalogVersionOptions(p: Payload, user: CrmActor, input: unknown) {
  quoteV3Boundary(true);
  let query;
  try {
    query = parseCatalogVersionOptions(input);
  } catch {
    return fail(400);
  }
  if (user?.collection !== "staff") return fail(403);
  let transactionID: string | number | null = null;
  let authorized = false;
  try {
    transactionID = await p.db.beginTransaction({ isolationLevel: "read committed" });
    if (!transactionID) return fail();
    const req = { transactionID };
    const db = transactionSession(p, transactionID).db;
    await db.execute("SET TRANSACTION READ ONLY");
    for (const lock of [726271, 726281, 726272])
      await db.execute(`SELECT pg_advisory_xact_lock_shared(${lock})`);
    const actor = await currentNativeActor(p, user, req);
    if (!isManager(actor) || actor.id !== query.expectedActorID) return fail(403);
    if (!isAdmin(actor) && relationID(actor.team) !== query.teamID) return fail(404);
    authorized = true;

    const find = async <T extends CollectionSlug>(
      collection: T,
      where: Where,
      limit = 2,
      select?: TypedCollectionSelect[T],
    ) => p.find({ collection, req, depth: 0, limit, select, where, sort: "id" });
    const teamScope = (id: number): Where => ({
      and: [{ id: { equals: id } }, { team: { equals: query.teamID } }],
    });
    const capabilitySelect = Object.fromEntries(
      capabilityFields.map((field) => [field, true]),
    ) as TypedCollectionSelect["provider-capabilities"];
    const now = new Date().toISOString();
    const candidateFor = async (
      row: { id: number } & object,
      includeBackup = true,
    ): Promise<{
      candidate: CapabilityCandidate;
      backup?: CapabilityCandidate;
      reviewerActive: boolean;
      backupReviewerActive?: boolean;
    } | null> => {
      const capability = projectCapability(row);
      if (
        capability.team !== query.teamID ||
        capability.productKey !== query.productKey ||
        capability.actionCode !== query.actionCode ||
        capability.city !== query.city
      )
        return fail();
      if (capability.reviewState !== "verified" || capability.accepting !== "open") return null;
      const owner = (
        await find("staff", teamScope(capability.owner), 1, {
          team: true,
          active: true,
        })
      ).docs[0];
      const reviewer = capability.checkedBy
        ? (
            await find("staff", teamScope(capability.checkedBy), 1, {
              team: true,
              active: true,
            })
          ).docs[0]
        : undefined;
      const subject =
        capability.subjectType === "staff"
          ? (
              await find("staff", teamScope(capability.staff!), 1, {
                team: true,
                active: true,
              })
            ).docs[0]
          : (
              await find("providers", teamScope(capability.provider!), 1, {
                team: true,
                status: true,
              })
            ).docs[0];
      if (!owner || !reviewer || !subject) return fail();
      const candidate = {
        id: row.id,
        definition: capability,
        subject:
          capability.subjectType === "staff"
            ? {
                kind: "staff" as const,
                id: capability.staff!,
                team: query.teamID,
                active: "active" in subject && subject.active === true,
              }
            : {
                kind: "provider" as const,
                id: capability.provider!,
                team: query.teamID,
                status: "status" in subject ? subject.status : undefined,
              },
        owner: { id: capability.owner, team: query.teamID, active: owner.active === true },
      };
      if (capability.backup && includeBackup) {
        const backupRow = (
          await find("provider-capabilities", teamScope(capability.backup), 1, capabilitySelect)
        ).docs[0];
        if (!backupRow) return fail();
        const backup = await candidateFor(backupRow, false);
        if (!backup) return null;
        return {
          candidate,
          backup: backup.candidate,
          reviewerActive: reviewer.active === true,
          backupReviewerActive: backup.reviewerActive,
        };
      }
      return { candidate, backup: undefined, reviewerActive: reviewer.active === true };
    };
    const prices = await find(
      "catalog-price-versions",
      {
        and: [
          { team: { equals: query.teamID } },
          { productKey: { equals: query.productKey } },
          { actionCode: { equals: query.actionCode } },
          { currency: { equals: query.currency } },
          { unit: { equals: query.unit } },
          { state: { equals: "effective" } },
          { validFrom: { less_than: query.endsAt } },
          { validUntil: { greater_than: query.startsAt } },
        ],
      },
      1001,
    );
    if (prices.totalDocs > prices.docs.length || prices.docs.length > 1000) return fail();
    const applicable = uniqueCatalogPriceOption(prices.docs, query, now);
    if (!applicable) {
      await p.db.commitTransaction(transactionID);
      return { price: null };
    }

    const capabilities = await find(
      "provider-capabilities",
      {
        and: [
          { team: { equals: query.teamID } },
          { productKey: { equals: query.productKey } },
          { actionCode: { equals: query.actionCode } },
          { city: { equals: query.city } },
        ],
      },
      1001,
      capabilitySelect,
    );
    if (capabilities.totalDocs > capabilities.docs.length || capabilities.docs.length > 1000)
      return fail();
    const request = {
      productKey: query.productKey,
      actionCode: query.actionCode,
      city: query.city,
      language: query.language,
      startsAt: query.startsAt,
      endsAt: query.endsAt,
      now,
      requireBackup: false,
    };
    let eligible = false;
    for (const row of capabilities.docs) {
      const resolved = await candidateFor(row);
      if (
        resolved?.reviewerActive &&
        (!resolved.backup || resolved.backupReviewerActive) &&
        capabilityUsable(
          resolved.candidate,
          { ...request, requireBackup: Boolean(resolved.backup) },
          resolved.backup,
        ).eligible
      )
        eligible = true;
    }
    await p.db.commitTransaction(transactionID);
    return { price: eligible ? applicable : null };
  } catch (error) {
    if (transactionID) await p.db.rollbackTransaction(transactionID).catch(() => undefined);
    if (!authorized && error instanceof CrmError && [401, 403, 404].includes(error.status))
      return fail(error.status);
    return fail();
  }
}
