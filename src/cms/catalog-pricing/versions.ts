import { APIError, type CollectionConfig, type Field } from "payload";
import { isDeepStrictEqual } from "node:util";
import { normalizeVersionRecord } from "../../lib/catalog-version-storage";
export const versionStorageToken = Symbol("catalog-version-storage");
const deny = () => false;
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
        if (req.context.versionStorageToken === versionStorageToken && "data" in args && args.data)
          for (const key of ["team", "owner", "reviewedBy", "staff", "provider", "capability"]) {
            const value = Reflect.get(args.data, key);
            if (
              value != null &&
              (typeof value !== "number" ||
                !Number.isInteger(value) ||
                value < 1 ||
                value > 2147483647)
            )
              throw new APIError("版本关系必须使用有效数字ID", 400);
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
          for (const key of projection)
            if (
              data?.[key] !== undefined &&
              !isDeepStrictEqual(data[key], Reflect.get(normalized, key))
            )
              throw new Error("Contradictory projection");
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
