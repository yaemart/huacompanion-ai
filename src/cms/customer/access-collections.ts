import type { CollectionConfig, Field } from "payload";
import { protectCustomerAccess, preserveCustomerAccess } from "./access-hooks";
const deny = () => false;
const text = (
  name: string,
  maxLength: number,
  required = true,
): Extract<Field, { type: "text" }> => ({
  name,
  type: "text",
  maxLength,
  required,
});
const number = (name: string): Field => ({ name, type: "number", required: true, min: 1 });
const date = (name: string, required = true): Field => ({ name, type: "date", required });
const select = (name: string, options: string[]): Field => ({
  name,
  type: "select",
  options,
  required: true,
});
const rel = (
  name: string,
  relationTo:
    | "customer-accounts"
    | "staff"
    | "inquiries"
    | "service-cases"
    | "crm-inquiry-links"
    | "customer-inquiry-links"
    | "customer-business-grants"
    | "customer-access-cutovers",
  required = true,
): Extract<Field, { type: "relationship" }> => ({
  name,
  type: "relationship",
  relationTo,
  required,
});
const base = {
  access: { create: deny, read: deny, update: deny, delete: deny },
  endpoints: false as const,
  graphQL: false as const,
  admin: { hidden: true },
  lockDocuments: false as const,
  hooks: { beforeChange: [protectCustomerAccess], beforeDelete: [preserveCustomerAccess] },
};
export const customerAccessCollections: CollectionConfig[] = [
  {
    ...base,
    slug: "customer-business-grants",
    fields: [
      rel("customer", "customer-accounts"),
      select("targetKind", ["inquiry", "service-case"]),
      rel("inquiry", "inquiries", false),
      rel("serviceCase", "service-cases", false),
      select("capability", ["view", "confirm-quote"]),
      number("revision"),
    ],
  },
  {
    ...base,
    slug: "customer-grant-sources",
    fields: [
      rel("grant", "customer-business-grants"),
      select("kind", ["independent", "crm-link", "legacy-import"]),
      // 2000 Unicode characters can occupy 4000 UTF-16 units; the hook and SQL enforce characters.
      text("evidence", 4000),
      text("reason", 4000),
      rel("createdBy", "staff"),
      date("grantedAt"),
      rel("crmLink", "crm-inquiry-links", false),
      { name: "crmLinkRevision", type: "number", min: 1 },
      rel("legacyLink", "customer-inquiry-links", false),
      rel("cutover", "customer-access-cutovers", false),
      rel("revokedBy", "staff", false),
      date("revokedAt", false),
      text("revocationReason", 4000, false),
    ],
  },
  {
    ...base,
    slug: "customer-access-cutovers",
    fields: [
      { ...rel("customer", "customer-accounts"), unique: true },
      number("revision"),
      select("kind", ["import", "native"]),
      rel("appliedBy", "staff", false),
      date("appliedAt"),
      text("baselineDigest", 64),
      { name: "coverage", type: "json", required: true },
      { name: "reviewCases", type: "json", required: true },
    ],
  },
  {
    ...base,
    slug: "customer-access-receipts",
    fields: [
      select("principalKind", ["staff", "customer"]),
      rel("staff", "staff", false),
      rel("customer", "customer-accounts", false),
      text("operationKey", 36),
      { ...text("key", 100), unique: true },
      text("action", 40),
      text("inputDigest", 64),
      text("epoch", 64),
      { name: "result", type: "json", required: true },
    ],
  },
];
