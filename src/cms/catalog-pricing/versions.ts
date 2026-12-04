import { APIError, type CollectionConfig, type Field } from "payload";
import { isDeepStrictEqual } from "node:util";
import {
  normalizeVersionRecord,
  versionStorageProjection,
} from "../../lib/catalog-version-storage";
import type { VersionDraft } from "../../lib/catalog-pricing";
export const versionStorageToken = Symbol("catalog-version-storage");
const deny = () => false;
const ids = ["team", "owner", "reviewedBy", "staff", "provider", "capability"];
const projection = [
  "team",
  "productKey",
  "actionCode",
  "currency",
  "unit",
  "validFrom",
  "validUntil",
  "scopeRevision",
  "scenarioKey",
  "staff",
  "provider",
  "capability",
];
const text = (name: string, required = false, maxLength = 100): Field => ({
  name,
  type: "text",
  required,
  maxLength,
});
const references = { team: "teams", owner: "staff", reviewedBy: "staff" } as const;
export const catalogVersions: CollectionConfig[] = (["price", "cost"] as const).map((kind) => ({
  slug: `catalog-${kind}-versions`,
  admin: { hidden: true },
  lockDocuments: false,
  endpoints: false,
  graphQL: false,
  access: { create: deny, read: deny, update: deny, delete: deny, readVersions: deny },
  indexes: [
    {
      fields: [
        "team",
        "productKey",
        "actionCode",
        "currency",
        "unit",
        ...(kind === "cost" ? ["scenarioKey"] : []),
        "version",
      ],
      unique: true,
    },
  ],
  hooks: {
    beforeOperation: [
      ({ args, req }) => {
        if (
          req.context.versionStorageToken === versionStorageToken &&
          "data" in args &&
          args.data
        ) {
          const input = args.data;
          const keys = projection.filter((key) => Object.hasOwn(input, key));
          if (keys.length) {
            const definition = Reflect.get(input, "definition");
            if (!definition || typeof definition !== "object")
              throw new APIError("版本投影需要完整正文", 400);
            const expected = versionStorageProjection(definition as VersionDraft);
            for (const key of keys)
              if (!isDeepStrictEqual(Reflect.get(input, key), Reflect.get(expected, key)))
                throw new APIError("版本投影与正文不一致", 400);
          }
          for (const key of [...ids, "version", "revision"]) {
            const value = Reflect.get(args.data, key);
            if (
              value != null &&
              (typeof value !== "number" ||
                !Number.isSafeInteger(value) ||
                value < 1 ||
                value >
                  (["version", "revision"].includes(key) ? Number.MAX_SAFE_INTEGER : 2147483647))
            )
              throw new APIError("版本数字或ID无效", 400);
          }
        }
        return args;
      },
    ],
    beforeValidate: [
      ({ data, originalDoc, operation, req }) => {
        if (req.context.versionStorageToken !== versionStorageToken)
          throw new APIError("版本存储尚未开放", 503);
        try {
          const normalized = normalizeVersionRecord(
            kind,
            { ...originalDoc, ...data },
            operation === "update" ? originalDoc : undefined,
          );
          return { ...data, ...normalized };
        } catch {
          throw new APIError("版本存储内容无效", 400);
        }
      },
    ],
    beforeDelete: [
      () => {
        throw new APIError("版本历史不可删除", 403);
      },
    ],
  },
  fields: [
    ...Object.entries({
      ...references,
      ...(kind === "cost"
        ? ({ staff: "staff", provider: "providers", capability: "provider-capabilities" } as const)
        : {}),
    }).map(([name, relationTo]) => ({
      name,
      type: "relationship" as const,
      relationTo,
      required: name === "team" || name === "owner",
    })),
    ...["productKey", "actionCode", "currency", "unit"].map((name) => text(name, true)),
    ...["version", "revision"].map((name) => ({
      name,
      type: "number" as const,
      required: true,
      min: 1,
      max: Number.MAX_SAFE_INTEGER,
    })),
    {
      name: "state",
      type: "select",
      required: true,
      options: ["draft", "review", "effective", "retired"],
    },
    ...["validFrom", "validUntil", "reviewedAt"].map((name) => ({ name, type: "date" as const })),
    text("scopeRevision", false, 64),
    ...(kind === "cost" ? [text("scenarioKey", false, 160)] : []),
    text("reviewReason", false, 2000),
    text("retireReason", false, 2000),
    { name: "definition", type: "json", required: true },
  ],
}));
