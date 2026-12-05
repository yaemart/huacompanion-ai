import { APIError, type CollectionConfig } from "payload";
import { versionStorageToken } from "./versions";
const deny = () => false;
const refs = {
  actor: "staff",
  team: "teams",
  price: "catalog-price-versions",
  cost: "catalog-cost-versions",
} as const;
export const catalogVersionEvents: CollectionConfig = {
  slug: "catalog-version-events",
  admin: { hidden: true },
  endpoints: false,
  graphQL: false,
  lockDocuments: false,
  access: { create: deny, read: deny, update: deny, delete: deny, readVersions: deny },
  hooks: {
    beforeChange: [
      ({ data, operation, req }) => {
        if (operation !== "create" || req.context.versionStorageToken !== versionStorageToken)
          throw new APIError("版本回执只允许内部追加", 503);
        return data;
      },
    ],
    beforeDelete: [
      () => {
        throw new APIError("版本回执不可删除", 403);
      },
    ],
  },
  fields: [
    { name: "key", type: "text", required: true, unique: true, maxLength: 80 },
    ...Object.entries(refs).map(([name, relationTo]) => ({
      name,
      relationTo,
      type: "relationship" as const,
      required: name === "actor" || name === "team",
    })),
    ...["kind", "action", "operationKey", "inputDigest", "epoch", "resultDigest"].map((name) => ({
      name,
      type: "text" as const,
      required: true,
      maxLength: 64,
    })),
    { name: "result", type: "json", required: true },
  ],
};
