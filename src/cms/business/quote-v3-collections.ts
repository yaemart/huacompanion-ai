import { APIError, type CollectionConfig, type Field } from "payload";
import { validateQuoteV3Stored } from "../../lib/quote-v3-contract";
import { quoteV3StorageSession, quoteV3StorageToken } from "./quote-v3-trusted";

const metadata = ["contractSchema", "contractFingerprint", "termsRevision", "termsSource"];
export const quoteV3Fields: Field[] = [
  { name: "contractSchema", type: "number", min: 3, max: 3 },
  { name: "contractFingerprint", type: "text", maxLength: 64 },
  { name: "termsRevision", type: "text", maxLength: 64 },
  { name: "termsSource", type: "json" },
];
export const quoteV3Hooks: CollectionConfig["hooks"] = {
  beforeOperation: [
    async ({ args, operation, req }) => {
      if (req.context.quoteV3StorageToken === quoteV3StorageToken)
        await quoteV3StorageSession(req.payload, req);
      else if (["read", "count", "readDistinct"].includes(operation) && !("id" in args))
        Reflect.set(args, "where", {
          and: [
            Reflect.get(args, "where") ?? {},
            { or: [{ lineFormat: { not_equals: 3 } }, { lineFormat: { exists: false } }] },
          ],
        });
      return args;
    },
  ],
  beforeValidate: [
    async ({ data, originalDoc, req, operation }) => {
      if (data?.lineFormat != null && ![2, 3].includes(data.lineFormat))
        throw new APIError("报价格式号无效", 400);
      if (originalDoc?.lineFormat !== 3) {
        if (data?.lineFormat === 3 || metadata.some((key) => data?.[key] != null))
          throw new APIError("格式3仅允许受信适配器创建", 503);
        return data;
      }
      const db = await quoteV3StorageSession(req.payload, req);
      if (operation !== "update") throw new APIError("格式3历史不可替换", 503);
      validateQuoteV3Stored({ ...originalDoc, ...data });
      await db.execute("SELECT set_config('hua.quote_v3_write','on',true)");
      return data;
    },
  ],
  afterRead: [
    async ({ doc, req }) => {
      const format = Object.hasOwn(doc, "lineFormat")
        ? doc.lineFormat
        : Reflect.get(
            (await req.payload.db.findOne({
              collection: "service-quotes",
              where: { id: { equals: doc.id } },
              select: { lineFormat: true },
              req,
            })) ?? {},
            "lineFormat",
          );
      if (format === 3) await quoteV3StorageSession(req.payload, req);
      return doc;
    },
  ],
};
const deny = () => false;
export const quoteV3CatalogLinks: CollectionConfig = {
  slug: "service-quote-catalog-links",
  admin: { hidden: true },
  endpoints: false,
  graphQL: false,
  lockDocuments: false,
  timestamps: false,
  access: { create: deny, read: deny, update: deny, delete: deny, readVersions: deny },
  indexes: [{ fields: ["quote", "lineId"], unique: true }],
  hooks: {
    beforeOperation: [
      async ({ args, req }) => {
        await quoteV3StorageSession(req.payload, req);
        return args;
      },
    ],
    beforeValidate: [
      () => {
        throw new APIError("目录引用仅允许受信适配器创建", 503);
      },
    ],
  },
  fields: [
    ...Object.entries({
      quote: "service-quotes",
      team: "teams",
      price: "catalog-price-versions",
      capability: "provider-capabilities",
      staff: "staff",
      provider: "providers",
    } as const).map(([name, relationTo]) => ({
      name,
      type: "relationship" as const,
      relationTo,
      required: name !== "staff" && name !== "provider",
    })),
    { name: "lineId", type: "text", required: true },
    { name: "definition", type: "json", required: true },
  ],
};
export const quoteV3CostSnapshots: CollectionConfig = {
  ...quoteV3CatalogLinks,
  slug: "service-quote-cost-snapshots",
  fields: [
    { name: "quote", type: "relationship", relationTo: "service-quotes", required: true },
    { name: "lineId", type: "text", required: true },
    { name: "costVersion", type: "relationship", relationTo: "catalog-cost-versions" },
    { name: "snapshot", type: "json", required: true },
    { name: "definition", type: "json" },
  ],
};
export const quoteV3EvidenceCollections: CollectionConfig[] = [
  {
    ...quoteV3CatalogLinks,
    slug: "service-quote-v3-review-proofs",
    indexes: [{ fields: ["quote", "reviewEvent"], unique: true }],
    fields: [
      { name: "quote", type: "relationship", relationTo: "service-quotes", required: true },
      { name: "reviewEvent", type: "relationship", relationTo: "service-events", required: true },
      { name: "reviewer", type: "relationship", relationTo: "staff", required: true },
      { name: "record", type: "json", required: true },
    ],
  },
  {
    ...quoteV3CatalogLinks,
    slug: "service-quote-v3-receipts",
    indexes: ["staff", "customer"].map((field) => ({
      fields: [field, "operationKey"],
      unique: true,
    })),
    fields: [
      ...Object.entries({
        serviceCase: "service-cases",
        quote: "service-quotes",
        event: "service-events",
        staff: "staff",
        customer: "customer-accounts",
      } as const).map(([name, relationTo]) => ({
        name,
        type: "relationship" as const,
        relationTo,
        required: ["serviceCase", "event"].includes(name),
      })),
      { name: "operationKey", type: "text", required: true },
      { name: "intentReason", type: "textarea", maxLength: 2000 },
      { name: "record", type: "json", required: true },
    ],
  },
];
