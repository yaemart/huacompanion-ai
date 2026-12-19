import { APIError, type CollectionConfig, type CollectionSlug, type Field } from "payload";

const deny = () => false;
const text = (name: string): Field => ({ name, type: "text", required: true });
const number = (name: string): Field => ({ name, type: "number", required: true });
function hidden(slug: CollectionSlug, fields: Field[]): CollectionConfig {
  return {
    slug,
    fields: [
      text("actorKind"),
      number("actorID"),
      text("operationKey"),
      text("action"),
      text("inputDigest"),
      text("factDigest"),
      ...fields,
    ],
    admin: { hidden: true },
    graphQL: false,
    endpoints: false,
    timestamps: false,
    lockDocuments: false,
    access: { read: deny, create: deny, update: deny, delete: deny, readVersions: deny },
    hooks: {
      beforeOperation: [
        () => {
          throw new APIError("资金记录仅允许受信事务访问", 403);
        },
      ],
    },
  };
}
export const financeCollections = [
  hidden("finance-events", [
    { name: "staff", type: "relationship", relationTo: "staff" },
    { name: "customer", type: "relationship", relationTo: "customer-accounts" },
    { name: "occurredAt", type: "date", required: true },
  ]),
  hidden("finance-receipts", [
    {
      name: "event",
      type: "relationship",
      relationTo: "finance-events",
      required: true,
      unique: true,
    },
    number("objectID"),
    number("revision"),
    text("resultCode"),
    text("signature"),
  ]),
];
