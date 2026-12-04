import { APIError, type CollectionConfig } from "payload";
import { capabilityWriteToken } from "./capabilities";
const deny = () => false;
const references = { actor: "staff", team: "teams", capability: "provider-capabilities" } as const;
export const capabilityOperations: CollectionConfig = {
  slug: "capability-operations",
  admin: { hidden: true },
  endpoints: false,
  graphQL: false,
  lockDocuments: false,
  access: { create: deny, read: deny, update: deny, delete: deny, readVersions: deny },
  hooks: {
    beforeChange: [
      ({ data, operation, req }) => {
        if (operation !== "create" || req.context.capabilityWriteToken !== capabilityWriteToken)
          throw new APIError("能力回执只允许内部追加", 503);
        return data;
      },
    ],
    beforeDelete: [
      () => {
        throw new APIError("能力回执不可删除", 403);
      },
    ],
  },
  fields: [
    { name: "key", type: "text", required: true, unique: true, maxLength: 80 },
    ...Object.entries(references).map(([name, relationTo]) => ({
      name,
      type: "relationship" as const,
      relationTo,
      required: true,
    })),
    ...["operationKey", "action", "inputDigest", "epoch", "resultDigest"].map((name) => ({
      name,
      type: "text" as const,
      required: true,
      maxLength: 64,
    })),
    { name: "result", type: "json", required: true },
  ],
};
