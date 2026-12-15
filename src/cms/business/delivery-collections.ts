import { APIError, type CollectionConfig, type CollectionSlug, type Field } from "payload";

const deny = () => false;
const relation = (name: string, relationTo: CollectionSlug, required = true): Field => ({
  name,
  type: "relationship",
  relationTo,
  required,
});
const text = (name: string): Field => ({ name, type: "text", required: true });
const number = (name: string): Field => ({ name, type: "number", required: true });
const actors = () => [
  relation("staff", "staff", false),
  relation("customer", "customer-accounts", false),
];
const parent = () => relation("serviceCase", "service-cases");
const quote = () => relation("quote", "service-quotes");
const batch = () => relation("batch", "delivery-batches");
function hidden(slug: CollectionSlug, fields: Field[]): CollectionConfig {
  return {
    slug,
    fields,
    admin: { hidden: true },
    graphQL: false,
    endpoints: false,
    timestamps: false,
    lockDocuments: false,
    access: { read: deny, create: deny, update: deny, delete: deny, readVersions: deny },
    hooks: {
      beforeOperation: [
        () => {
          throw new APIError("交付记录仅允许受信事务访问", 403);
        },
      ],
    },
  };
}
export const deliveryCollections = [
  hidden("delivery-batches", [
    parent(),
    quote(),
    number("quoteRevision"),
    text("contractFingerprint"),
    relation("confirmationEvent", "service-events"),
  ]),
  hidden("delivery-items", [
    batch(),
    parent(),
    quote(),
    text("lineId"),
    number("quantity"),
    text("unit"),
    text("status"),
    number("revision"),
  ]),
  hidden("delivery-bindings", [
    batch(),
    relation("item", "delivery-items"),
    parent(),
    quote(),
    text("lineId"),
    number("quoteRevision"),
    text("contractFingerprint"),
  ]),
  hidden("delivery-events", [
    batch(),
    parent(),
    ...actors(),
    text("action"),
    { name: "occurredAt", type: "date", required: true },
  ]),
  hidden("delivery-receipts", [
    batch(),
    parent(),
    relation("event", "delivery-events"),
    ...actors(),
    text("operationKey"),
    text("inputDigest"),
    text("signature"),
  ]),
];
