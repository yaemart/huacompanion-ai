import { CrmError } from "../../lib/crm";
import { catalogInstant } from "../../lib/quote-time";
import {
  quoteV3Integer,
  quoteV3Shape as shape,
  quoteV3Text as text,
  quoteV3Choice as choice,
  quoteV3Literal as literal,
  quoteV3UUID as uuid,
  quoteV3Digest as digest,
} from "../../lib/quote-v3-contract";

export const resourceFail = (status = 409): never => {
  throw new CrmError("当前安排不可用，请重新核对", status);
};
export const id = quoteV3Integer(2147483647);
const actor = { expectedActorID: id, operationKey: uuid };
const slot = { startsAt: catalogInstant, endsAt: catalogInstant };
export const item = {
  protocol: literal("delivery-resources-v1"),
  ...actor,
  caseID: id,
  expectedCaseRevision: quoteV3Integer(),
  itemID: id,
  expectedItemRevision: id,
  quoteID: id,
  quoteRevision: quoteV3Integer(),
  lineId: uuid,
  contractFingerprint: digest,
};
export const capacityInput = shape({
  protocol: literal("delivery-capacity-v1"),
  ...actor,
  teamID: id,
  subjectType: choice(["staff", "provider"] as const),
  subjectID: id,
  capacity: quoteV3Integer(10000),
  ...slot,
  evidence: text(1000),
  poolName: text(200),
  requiredFor(value) {
    if (!Array.isArray(value) || value.length > 100) return resourceFail(400);
    const ids = Array.from(value, id).sort((a, b) => a - b);
    if (new Set(ids).size !== ids.length) return resourceFail(400);
    return ids;
  },
});
export const reserveInput = shape({
  ...item,
  ...slot,
  expiresAt: catalogInstant,
  location: text(500),
  customerConditions: text(1000),
});
export const confirmInput = shape({
  ...item,
  source: choice(["verified-roster", "written-provider"] as const),
  reference: text(500),
  executor: text(200),
  validUntil: catalogInstant,
});
export const startInput = shape(item);
export const releaseInput = shape({ ...item, reason: text(1000) });
export type CapacityInput = ReturnType<typeof capacityInput>;
export type ItemInput = Omit<ReturnType<typeof startInput>, "protocol"> & {
  protocol: "delivery-resources-v1" | "delivery-execution-v1";
};
export type ResourceAction =
  "capacity" | "reserve" | "confirm" | "start" | "release" | "work" | "pause" | "resume";
export type ResourceResult = { revision: number; status: string };
export function parse<T>(reader: (raw: unknown) => T, raw: unknown) {
  try {
    return reader(raw);
  } catch {
    return resourceFail(400);
  }
}
