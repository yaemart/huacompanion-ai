import { financeCollections } from "./cms/finance/collections";
import { deliveryCollections } from "./cms/business/delivery-collections";
import { catalogVersionEvents } from "./cms/catalog-pricing/version-events";
import { catalogVersions } from "./cms/catalog-pricing/versions";
import { crmCollections } from "./cms/crm/collections";
import { providerCapabilities } from "./cms/catalog-pricing/capabilities";
import { capabilityOperations } from "./cms/catalog-pricing/operations";
import { applyStaffDateColumns } from "./cms/staff-date-columns";
import { PublicCompanySettings } from "./cms/company";
import { businessCollections } from "./cms/business/collections";
import {
  quoteV3CatalogLinks,
  quoteV3CostSnapshots,
  quoteV3EvidenceCollections,
} from "./cms/business/quote-v3-collections";
import { quoteTemplateSettings } from "./cms/business/quote-templates";
import { workflowCollections, workflowSettings } from "./cms/workflow/collections";
import { performanceCollections } from "./cms/performance/collections";
import { qualityCollections } from "./cms/quality/collections";
import { customerCollections, customerSettings } from "./cms/customer/collections";
import { subscriptionCollections } from "./cms/subscriptions/collections";
import { voiceCollections } from "./cms/support/voice";
import { callCollections } from "./cms/support/callCollections";
import { operationsCollections } from "./cms/support/operations";
import { supportSettings } from "./cms/support/settings";
import { SEOSettings } from "./cms/seo";
import { supportCollections } from "./cms/support/collections";
import "dotenv/config";
import { buildConfig } from "payload";
import { postgresAdapter } from "@payloadcms/db-postgres";
import { zh } from "@payloadcms/translations/languages/zh";
import { en } from "@payloadcms/translations/languages/en";
import path from "node:path";
import { contentCollections } from "./cms/content/collections";
import { sharedPolicyCollections } from "./cms/immigration/shared-collections";
import { ImmigrationPolicies } from "./cms/immigration/collections";
import { collections } from "./cms/collections";
import { inquiryReplyTemplates } from "./cms/inquiry-reply-templates";
const secret = process.env.PAYLOAD_SECRET;
if (!secret || secret.length < 32)
  throw new Error(
    "PAYLOAD_SECRET must contain at least 32 random characters. Run npm run local:db first.",
  );
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required.");
export default buildConfig({
  secret,
  serverURL: process.env.APP_URL || "http://127.0.0.1:3000",
  admin: {
    user: "staff",
    dateFormat: "yyyy-MM-dd HH:mm:ss",
    meta: { titleSuffix: " · 华伴管理后台" },
    importMap: { baseDir: path.resolve("src") },
    components: {
      beforeDashboard: ["/cms/Dashboard#Dashboard"],
      beforeNavLinks: ["/cms/ContentNav#ContentNav"],
    },
  },
  i18n: { supportedLanguages: { zh, en }, fallbackLanguage: "zh" },
  db: postgresAdapter({
    pool: { connectionString: process.env.DATABASE_URL, max: 10 },
    beforeSchemaInit: [
      ({ adapter, schema }) => {
        for (const table of ["workflow_events", "workflow_customer_notifications"])
          adapter.rawTables[table].columns.serviceCase.reference!.onDelete = "restrict";
        for (const field of ["team", "staff", "provider", "owner", "checkedBy", "backup"])
          adapter.rawTables.provider_capabilities.columns[field].reference!.onDelete = "restrict";
        for (const field of ["actor", "team", "capability"])
          adapter.rawTables.capability_operations.columns[field].reference!.onDelete = "restrict";
        for (const table of ["catalog_price_versions", "catalog_cost_versions"])
          for (const field of [
            "team",
            "owner",
            "reviewedBy",
            ...(table === "catalog_cost_versions" ? ["staff", "provider", "capability"] : []),
          ])
            adapter.rawTables[table].columns[field].reference!.onDelete = "restrict";
        for (const field of ["actor", "team", "price", "cost"])
          adapter.rawTables.catalog_version_events.columns[field].reference!.onDelete = "restrict";
        for (const field of ["quote", "team", "price", "capability", "staff", "provider"])
          adapter.rawTables.service_quote_catalog_links.columns[field].reference!.onDelete =
            "restrict";
        for (const field of ["quote", "costVersion"])
          adapter.rawTables.service_quote_cost_snapshots.columns[field].reference!.onDelete =
            "restrict";
        for (const [table, fields] of [
          ["service_quote_v3_review_proofs", ["quote", "reviewEvent", "reviewer"]],
          ["service_quote_v3_receipts", ["serviceCase", "quote", "event", "staff", "customer"]],
        ] as const)
          for (const field of fields)
            adapter.rawTables[table].columns[field].reference!.onDelete = "restrict";
        for (const collection of [...deliveryCollections, ...financeCollections]) {
          const columns = adapter.rawTables[collection.slug.replaceAll("-", "_")].columns;
          for (const column of Object.values(columns))
            if (column.reference) column.reference.onDelete = "restrict";
        }
        return schema;
      },
    ],
    push: process.env.APP_ENV === "local" && process.env.HUA_DEMO_SCHEMA_PUSH !== "false",
    migrationDir: path.resolve("src/migrations"),
  }),
  globals: [
    supportSettings,
    workflowSettings,
    customerSettings,
    SEOSettings,
    PublicCompanySettings,
    quoteTemplateSettings,
  ],
  collections: [
    ...collections,
    ...crmCollections,
    providerCapabilities,
    capabilityOperations,
    ...catalogVersions,
    catalogVersionEvents,
    inquiryReplyTemplates,
    ...contentCollections,
    ImmigrationPolicies,
    ...sharedPolicyCollections,
    ...supportCollections,
    ...voiceCollections,
    ...callCollections,
    ...operationsCollections,
    ...businessCollections,
    quoteV3CatalogLinks,
    quoteV3CostSnapshots,
    ...quoteV3EvidenceCollections,
    ...deliveryCollections,
    ...financeCollections,
    ...workflowCollections,
    ...performanceCollections,
    ...qualityCollections,
    ...customerCollections,
    ...subscriptionCollections,
  ],
  typescript: { outputFile: path.resolve("payload-types.ts") },
  csrf: [process.env.APP_URL || "http://127.0.0.1:3000"],
  graphQL: { disable: true },
  email: () => ({
    name: "unconfigured",
    defaultFromAddress: "unconfigured@huacompanion.invalid",
    defaultFromName: "华伴",
    sendEmail: async () => {
      throw new Error("邮件服务尚未配置，无法发送。请联系管理员。");
    },
  }),
}).then((config) => {
  for (const collection of config.collections) applyStaffDateColumns(collection.fields);
  return config;
});
