import { APIError, type CollectionConfig, type Field } from "payload";
import { capabilityFields, normalizeCapability } from "../../lib/provider-capabilities";
export const capabilityWriteToken = Symbol("capability-write");
const deny = () => false;
const relation = (
  name: string,
  relationTo: "staff" | "providers" | "teams" | "provider-capabilities",
  required = false,
): Field => ({ name, type: "relationship", relationTo, required });
const select = (name: string, options: string[]): Field => ({
  name,
  type: "select",
  options,
  required: true,
});
const date = (name: string): Field => ({ name, type: "date" });
export const providerCapabilities: CollectionConfig = {
  slug: "provider-capabilities",
  labels: { singular: "服务能力核实", plural: "服务能力核实" },
  admin: { hidden: true },
  lockDocuments: false,
  endpoints: false,
  graphQL: false,
  access: { create: deny, read: deny, update: deny, delete: deny, readVersions: deny },
  indexes: [{ fields: ["team", "productKey", "actionCode"] }],
  hooks: {
    beforeChange: [
      ({ data, originalDoc, req }) => {
        if (req.context.capabilityWriteToken !== capabilityWriteToken)
          throw new APIError("能力写入尚未开放", 503);
        const row = { ...originalDoc, ...data };
        const normalized = normalizeCapability(
          Object.fromEntries(capabilityFields.map((key) => [key, row[key]])),
        );
        return { ...data, ...normalized };
      },
    ],
    beforeDelete: [
      () => {
        throw new APIError("能力历史不可删除", 403);
      },
    ],
  },
  fields: [
    relation("team", "teams", true),
    select("subjectType", ["staff", "provider"]),
    relation("staff", "staff"),
    relation("provider", "providers"),
    relation("owner", "staff", true),
    { name: "productKey", type: "text", required: true, maxLength: 50 },
    { name: "actionCode", type: "text", required: true, maxLength: 50 },
    { name: "city", type: "text", required: true, maxLength: 30 },
    { name: "languages", type: "json", required: true },
    { name: "qualificationBasis", type: "textarea", maxLength: 4000 },
    relation("checkedBy", "staff"),
    date("checkedAt"),
    date("validFrom"),
    date("validUntil"),
    date("reviewDueAt"),
    select("reviewState", ["draft", "verified", "rejected"]),
    select("accepting", ["open", "paused"]),
    relation("backup", "provider-capabilities"),
    { name: "revision", type: "number", required: true, min: 1, max: Number.MAX_SAFE_INTEGER },
  ],
};
