import * as migration_20261226_143000_finance_outflow_day from "./20261226_143000_finance_outflow_day";
import * as migration_20261226_073000_finance_commission from "./20261226_073000_finance_commission";
import * as migration_20261225_223000_finance_service_evidence from "./20261225_223000_finance_service_evidence";
import * as migration_20261225_200000_finance_refund_reversals from "./20261225_200000_finance_refund_reversals";
import * as migration_20261223_210000_finance_outflows from "./20261223_210000_finance_outflows";
import * as migration_20261221_120000_finance_reconciliation from "./20261221_120000_finance_reconciliation";
import * as migration_20261221_080000_finance_transfers from "./20261221_080000_finance_transfers";
import * as migration_20261220_180000_finance_payments from "./20261220_180000_finance_payments";
import * as migration_20261220_200000_finance_allocations from "./20261220_200000_finance_allocations";
import * as migration_20261220_220000_finance_adjustments from "./20261220_220000_finance_adjustments";
import * as migration_20261220_230000_finance_amendments from "./20261220_230000_finance_amendments";
import * as migration_20261220_160000_finance_confirm from "./20261220_160000_finance_confirm";
import * as migration_20261220_140000_finance_terms from "./20261220_140000_finance_terms";
import * as migration_20261220_120000_finance_grants from "./20261220_120000_finance_grants";
import * as migration_20261220_100000_finance_identity from "./20261220_100000_finance_identity";
import * as migration_20261220_080000_finance_core from "./20261220_080000_finance_core";
import * as migration_20261217_160000_delivery_amendment_confirm from "./20261217_160000_delivery_amendment_confirm";
import * as migration_20261217_120000_delivery_amendments from "./20261217_120000_delivery_amendments";
import * as migration_20261217_080000_delivery_decisions from "./20261217_080000_delivery_decisions";
import * as migration_20261217_060000_delivery_execution from "./20261217_060000_delivery_execution";
import * as migration_20261216_210000_delivery_resources from "./20261216_210000_delivery_resources";
import * as migration_20261216_120000_delivery_parent from "./20261216_120000_delivery_parent";
import * as migration_20261215_153500_delivery_storage from "./20261215_153500_delivery_storage";
import * as migration_20261212_040000_quote_v3_lifecycle_reasons from "./20261212_040000_quote_v3_lifecycle_reasons";
import * as migration_20261209_140000_quote_v3_evidence from "./20261209_140000_quote_v3_evidence";
import * as migration_20261209_110000_quote_v3_cost_storage from "./20261209_110000_quote_v3_cost_storage";
import * as migration_20261209_080026_quote_v3_public_storage from "./20261209_080026_quote_v3_public_storage";
import * as migration_20261205_160000_catalog_version_approval from "./20261205_160000_catalog_version_approval";
import * as migration_20261205_140000_catalog_version_retirement from "./20261205_140000_catalog_version_retirement";
import * as migration_20261205_110000_catalog_version_events from "./20261205_110000_catalog_version_events";
import * as migration_20261205_090000_catalog_versions from "./20261205_090000_catalog_versions";
import * as migration_20261204_120000_provider_capabilities from "./20261204_120000_provider_capabilities";
import * as migration_20261204_150000_capability_operations from "./20261204_150000_capability_operations";
import * as migration_20261129_110000_customer_notification_targets from "./20261129_110000_customer_notification_targets";
import * as migration_20261129_100000_customer_business_access from "./20261129_100000_customer_business_access";
import * as migration_20261128_190000_crm_followup_cutover from "./20261128_190000_crm_followup_cutover";
import * as migration_20261128_170000_crm_followups from "./20261128_170000_crm_followups";
import * as migration_20261128_130000_crm_inquiry_links from "./20261128_130000_crm_inquiry_links";
import * as migration_20261128_090000_crm_core from "./20261128_090000_crm_core";
import * as migration_20261126_090000_subscription_signed_feedback from "./20261126_090000_subscription_signed_feedback";
import * as migration_20261126_130000_exhibition_reminders from "./20261126_130000_exhibition_reminders";
import * as migration_20261125_120000_subscription_campaign_feedback from "./20261125_120000_subscription_campaign_feedback";
import * as migration_20261124_090000_subscription_campaign_continuation from "./20261124_090000_subscription_campaign_continuation";
import * as migration_20261122_210000_local_mail_dispatch from "./20261122_210000_local_mail_dispatch";
import * as migration_20261121_213000_subscription_campaign_mock_attempts from "./20261121_213000_subscription_campaign_mock_attempts";
import * as migration_20261121_190000_subscription_campaign_cancel from "./20261121_190000_subscription_campaign_cancel";
import * as migration_20261121_150000_subscription_campaign_control from "./20261121_150000_subscription_campaign_control";
import * as migration_20261121_130000_subscription_campaign_mock_leases from "./20261121_130000_subscription_campaign_mock_leases";
import * as migration_20261121_090000_subscription_campaign_mock_quota from "./20261121_090000_subscription_campaign_mock_quota";
import * as migration_20261120_170000_subscription_campaign_recheck from "./20261120_170000_subscription_campaign_recheck";
import * as migration_20261120_150000_subscription_campaign_freeze from "./20261120_150000_subscription_campaign_freeze";
import * as migration_20261120_090000_subscription_campaign_grants from "./20261120_090000_subscription_campaign_grants";
import * as migration_20261118_090000_subscription_delivery from "./20261118_090000_subscription_delivery";
import * as migration_20261118_130000_policy_subscription_mail from "./20261118_130000_policy_subscription_mail";
import * as migration_20261117_210000_subscription_mail_queue from "./20261117_210000_subscription_mail_queue";
import * as migration_20261117_120000_subscription_data from "./20261117_120000_subscription_data";
import * as migration_20261115_210000_staff_scorecard from "./20261115_210000_staff_scorecard";
import * as migration_20261115_130000_performance_incidents from "./20261115_130000_performance_incidents";
import * as migration_20261115_080000_staff_daily_digest from "./20261115_080000_staff_daily_digest";
import * as migration_20261109_120000_intake_followups from "./20261109_120000_intake_followups";
import * as migration_20261111_100000_quote_templates from "./20261111_100000_quote_templates";
import * as migration_20261113_100000_quote_line_foundation from "./20261113_100000_quote_line_foundation";
import * as migration_20261113_110000_quote_line_review from "./20261113_110000_quote_line_review";
import * as migration_20261113_120000_quote_customer_copy from "./20261113_120000_quote_customer_copy";
import * as migration_20261114_080000_inquiry_reply_templates from "./20261114_080000_inquiry_reply_templates";
import * as migration_20261109_080000_inquiry_reply from "./20261109_080000_inquiry_reply";
import * as migration_20261108_220000_public_company from "./20261108_220000_public_company";
import * as migration_20261108_160000_policy_note_tasks from "./20261108_160000_policy_note_tasks";
import * as migration_20261108_140000_policy_shared_foundation from "./20261108_140000_policy_shared_foundation";
import * as migration_20261108_120000_policy_stay_hours from "./20261108_120000_policy_stay_hours";
import * as migration_20261026_233245_initial_backend from "./20261026_233245_initial_backend";
import * as migration_20261026_233703_intake_limits from "./20261026_233703_intake_limits";
import * as migration_20261027_000251_content_center from "./20261027_000251_content_center";
import * as migration_20261027_003459_content_sections from "./20261027_003459_content_sections";
import * as migration_20261027_052934_service_catalog from "./20261027_052934_service_catalog";
import * as migration_20261028_000000_seven_locales from "./20261028_000000_seven_locales";
import * as migration_20261029_000000_coordination_stage from "./20261029_000000_coordination_stage";
import * as migration_20261029_013605_staff_permissions from "./20261029_013605_staff_permissions";
import * as migration_20261029_014325_content_contributors from "./20261029_014325_content_contributors";
import * as migration_20261029_024218_city_life_permissions from "./20261029_024218_city_life_permissions";
import * as migration_20261030_000212_housekeeping from "./20261030_000212_housekeeping";
import * as migration_20261030_005114_customer_support from "./20261030_005114_customer_support";
import * as migration_20261030_005604_support_request_draft from "./20261030_005604_support_request_draft";
import * as migration_20261030_005946_support_ai_revision from "./20261030_005946_support_ai_revision";
import * as migration_20261030_010427_support_translation from "./20261030_010427_support_translation";
import * as migration_20261030_095004_support_feature_settings from "./20261030_095004_support_feature_settings";
import * as migration_20261030_233618_support_multimodal from "./20261030_233618_support_multimodal";
import * as migration_20261031_033746_business_platform from "./20261031_033746_business_platform";
import * as migration_20261031_034016_customer_notifications from "./20261031_034016_customer_notifications";
import * as migration_20261031_054202_business_ai from "./20261031_054202_business_ai";
import * as migration_20261101_022501_page_seo from "./20261101_022501_page_seo";
import * as migration_20261101_025904_intake_client_limits from "./20261101_025904_intake_client_limits";
import * as migration_20261101_030726_trial_feature_defaults from "./20261101_030726_trial_feature_defaults";
import * as migration_20261101_082855_immigration_policies from "./20261101_082855_immigration_policies";
import * as migration_20261101_091015_immigration_policy_workflow from "./20261101_091015_immigration_policy_workflow";
import * as migration_20261102_050750_visa_search from "./20261102_050750_visa_search";

export const migrations = [
  {
    up: migration_20261026_233245_initial_backend.up,
    down: migration_20261026_233245_initial_backend.down,
    name: "20261026_233245_initial_backend",
  },
  {
    up: migration_20261026_233703_intake_limits.up,
    down: migration_20261026_233703_intake_limits.down,
    name: "20261026_233703_intake_limits",
  },
  {
    up: migration_20261027_000251_content_center.up,
    down: migration_20261027_000251_content_center.down,
    name: "20261027_000251_content_center",
  },
  {
    up: migration_20261027_003459_content_sections.up,
    down: migration_20261027_003459_content_sections.down,
    name: "20261027_003459_content_sections",
  },
  {
    up: migration_20261027_052934_service_catalog.up,
    down: migration_20261027_052934_service_catalog.down,
    name: "20261027_052934_service_catalog",
  },
  {
    up: migration_20261028_000000_seven_locales.up,
    down: migration_20261028_000000_seven_locales.down,
    name: "20261028_000000_seven_locales",
  },
  {
    up: migration_20261029_000000_coordination_stage.up,
    down: migration_20261029_000000_coordination_stage.down,
    name: "20261029_000000_coordination_stage",
  },
  {
    up: migration_20261029_013605_staff_permissions.up,
    down: migration_20261029_013605_staff_permissions.down,
    name: "20261029_013605_staff_permissions",
  },
  {
    up: migration_20261029_014325_content_contributors.up,
    down: migration_20261029_014325_content_contributors.down,
    name: "20261029_014325_content_contributors",
  },
  {
    up: migration_20261029_024218_city_life_permissions.up,
    down: migration_20261029_024218_city_life_permissions.down,
    name: "20261029_024218_city_life_permissions",
  },
  {
    up: migration_20261030_000212_housekeeping.up,
    down: migration_20261030_000212_housekeeping.down,
    name: "20261030_000212_housekeeping",
  },
  {
    up: migration_20261030_005114_customer_support.up,
    down: migration_20261030_005114_customer_support.down,
    name: "20261030_005114_customer_support",
  },
  {
    up: migration_20261030_005604_support_request_draft.up,
    down: migration_20261030_005604_support_request_draft.down,
    name: "20261030_005604_support_request_draft",
  },
  {
    up: migration_20261030_005946_support_ai_revision.up,
    down: migration_20261030_005946_support_ai_revision.down,
    name: "20261030_005946_support_ai_revision",
  },
  {
    up: migration_20261030_010427_support_translation.up,
    down: migration_20261030_010427_support_translation.down,
    name: "20261030_010427_support_translation",
  },
  {
    up: migration_20261030_095004_support_feature_settings.up,
    down: migration_20261030_095004_support_feature_settings.down,
    name: "20261030_095004_support_feature_settings",
  },
  {
    up: migration_20261030_233618_support_multimodal.up,
    down: migration_20261030_233618_support_multimodal.down,
    name: "20261030_233618_support_multimodal",
  },
  {
    up: migration_20261031_033746_business_platform.up,
    down: migration_20261031_033746_business_platform.down,
    name: "20261031_033746_business_platform",
  },
  {
    up: migration_20261031_034016_customer_notifications.up,
    down: migration_20261031_034016_customer_notifications.down,
    name: "20261031_034016_customer_notifications",
  },
  {
    up: migration_20261031_054202_business_ai.up,
    down: migration_20261031_054202_business_ai.down,
    name: "20261031_054202_business_ai",
  },
  {
    up: migration_20261101_022501_page_seo.up,
    down: migration_20261101_022501_page_seo.down,
    name: "20261101_022501_page_seo",
  },
  {
    up: migration_20261101_025904_intake_client_limits.up,
    down: migration_20261101_025904_intake_client_limits.down,
    name: "20261101_025904_intake_client_limits",
  },
  {
    up: migration_20261101_030726_trial_feature_defaults.up,
    down: migration_20261101_030726_trial_feature_defaults.down,
    name: "20261101_030726_trial_feature_defaults",
  },
  {
    up: migration_20261101_082855_immigration_policies.up,
    down: migration_20261101_082855_immigration_policies.down,
    name: "20261101_082855_immigration_policies",
  },
  {
    up: migration_20261101_091015_immigration_policy_workflow.up,
    down: migration_20261101_091015_immigration_policy_workflow.down,
    name: "20261101_091015_immigration_policy_workflow",
  },
  {
    up: migration_20261102_050750_visa_search.up,
    down: migration_20261102_050750_visa_search.down,
    name: "20261102_050750_visa_search",
  },
  {
    up: migration_20261108_120000_policy_stay_hours.up,
    down: migration_20261108_120000_policy_stay_hours.down,
    name: "20261108_120000_policy_stay_hours",
  },
  {
    up: migration_20261108_140000_policy_shared_foundation.up,
    down: migration_20261108_140000_policy_shared_foundation.down,
    name: "20261108_140000_policy_shared_foundation",
  },
  {
    up: migration_20261108_160000_policy_note_tasks.up,
    down: migration_20261108_160000_policy_note_tasks.down,
    name: "20261108_160000_policy_note_tasks",
  },
  {
    up: migration_20261108_220000_public_company.up,
    down: migration_20261108_220000_public_company.down,
    name: "20261108_220000_public_company",
  },
  {
    up: migration_20261109_080000_inquiry_reply.up,
    down: migration_20261109_080000_inquiry_reply.down,
    name: "20261109_080000_inquiry_reply",
  },
  {
    up: migration_20261109_120000_intake_followups.up,
    down: migration_20261109_120000_intake_followups.down,
    name: "20261109_120000_intake_followups",
  },
  {
    up: migration_20261111_100000_quote_templates.up,
    down: migration_20261111_100000_quote_templates.down,
    name: "20261111_100000_quote_templates",
  },
  {
    up: migration_20261113_100000_quote_line_foundation.up,
    down: migration_20261113_100000_quote_line_foundation.down,
    name: "20261113_100000_quote_line_foundation",
  },
  {
    up: migration_20261113_110000_quote_line_review.up,
    down: migration_20261113_110000_quote_line_review.down,
    name: "20261113_110000_quote_line_review",
  },
  {
    up: migration_20261113_120000_quote_customer_copy.up,
    down: migration_20261113_120000_quote_customer_copy.down,
    name: "20261113_120000_quote_customer_copy",
  },
  {
    up: migration_20261114_080000_inquiry_reply_templates.up,
    down: migration_20261114_080000_inquiry_reply_templates.down,
    name: "20261114_080000_inquiry_reply_templates",
  },
  {
    up: migration_20261115_080000_staff_daily_digest.up,
    down: migration_20261115_080000_staff_daily_digest.down,
    name: "20261115_080000_staff_daily_digest",
  },
  {
    up: migration_20261115_130000_performance_incidents.up,
    down: migration_20261115_130000_performance_incidents.down,
    name: "20261115_130000_performance_incidents",
  },
  {
    up: migration_20261115_210000_staff_scorecard.up,
    down: migration_20261115_210000_staff_scorecard.down,
    name: "20261115_210000_staff_scorecard",
  },
  {
    up: migration_20261117_120000_subscription_data.up,
    down: migration_20261117_120000_subscription_data.down,
    name: "20261117_120000_subscription_data",
  },
  {
    up: migration_20261117_210000_subscription_mail_queue.up,
    down: migration_20261117_210000_subscription_mail_queue.down,
    name: "20261117_210000_subscription_mail_queue",
  },
  {
    up: migration_20261118_090000_subscription_delivery.up,
    down: migration_20261118_090000_subscription_delivery.down,
    name: "20261118_090000_subscription_delivery",
  },
  {
    up: migration_20261118_130000_policy_subscription_mail.up,
    down: migration_20261118_130000_policy_subscription_mail.down,
    name: "20261118_130000_policy_subscription_mail",
  },
  {
    up: migration_20261120_090000_subscription_campaign_grants.up,
    down: migration_20261120_090000_subscription_campaign_grants.down,
    name: "20261120_090000_subscription_campaign_grants",
  },
  {
    up: migration_20261120_110000_subscription_campaign_drafts.up,
    down: migration_20261120_110000_subscription_campaign_drafts.down,
    name: "20261120_110000_subscription_campaign_drafts",
  },
  {
    up: migration_20261120_130000_subscription_campaign_checks.up,
    down: migration_20261120_130000_subscription_campaign_checks.down,
    name: "20261120_130000_subscription_campaign_checks",
  },
  {
    up: migration_20261120_150000_subscription_campaign_freeze.up,
    down: migration_20261120_150000_subscription_campaign_freeze.down,
    name: "20261120_150000_subscription_campaign_freeze",
  },
  {
    up: migration_20261120_170000_subscription_campaign_recheck.up,
    down: migration_20261120_170000_subscription_campaign_recheck.down,
    name: "20261120_170000_subscription_campaign_recheck",
  },
  {
    up: migration_20261121_090000_subscription_campaign_mock_quota.up,
    down: migration_20261121_090000_subscription_campaign_mock_quota.down,
    name: "20261121_090000_subscription_campaign_mock_quota",
  },
  {
    up: migration_20261121_130000_subscription_campaign_mock_leases.up,
    down: migration_20261121_130000_subscription_campaign_mock_leases.down,
    name: "20261121_130000_subscription_campaign_mock_leases",
  },
  {
    up: migration_20261121_150000_subscription_campaign_control.up,
    down: migration_20261121_150000_subscription_campaign_control.down,
    name: "20261121_150000_subscription_campaign_control",
  },
  {
    up: migration_20261121_190000_subscription_campaign_cancel.up,
    down: migration_20261121_190000_subscription_campaign_cancel.down,
    name: "20261121_190000_subscription_campaign_cancel",
  },
  {
    up: migration_20261121_213000_subscription_campaign_mock_attempts.up,
    down: migration_20261121_213000_subscription_campaign_mock_attempts.down,
    name: "20261121_213000_subscription_campaign_mock_attempts",
  },
  {
    up: migration_20261122_210000_local_mail_dispatch.up,
    down: migration_20261122_210000_local_mail_dispatch.down,
    name: "20261122_210000_local_mail_dispatch",
  },
  {
    up: migration_20261124_090000_subscription_campaign_continuation.up,
    down: migration_20261124_090000_subscription_campaign_continuation.down,
    name: "20261124_090000_subscription_campaign_continuation",
  },
  {
    up: migration_20261125_120000_subscription_campaign_feedback.up,
    down: migration_20261125_120000_subscription_campaign_feedback.down,
    name: "20261125_120000_subscription_campaign_feedback",
  },
  {
    up: migration_20261126_090000_subscription_signed_feedback.up,
    down: migration_20261126_090000_subscription_signed_feedback.down,
    name: "20261126_090000_subscription_signed_feedback",
  },
  {
    up: migration_20261126_130000_exhibition_reminders.up,
    down: migration_20261126_130000_exhibition_reminders.down,
    name: "20261126_130000_exhibition_reminders",
  },
  {
    up: migration_20261128_090000_crm_core.up,
    down: migration_20261128_090000_crm_core.down,
    name: "20261128_090000_crm_core",
  },
  {
    up: migration_20261128_130000_crm_inquiry_links.up,
    down: migration_20261128_130000_crm_inquiry_links.down,
    name: "20261128_130000_crm_inquiry_links",
  },
  {
    up: migration_20261128_170000_crm_followups.up,
    down: migration_20261128_170000_crm_followups.down,
    name: "20261128_170000_crm_followups",
  },
  {
    up: migration_20261128_190000_crm_followup_cutover.up,
    down: migration_20261128_190000_crm_followup_cutover.down,
    name: "20261128_190000_crm_followup_cutover",
  },
  {
    up: migration_20261129_100000_customer_business_access.up,
    down: migration_20261129_100000_customer_business_access.down,
    name: "20261129_100000_customer_business_access",
  },
  {
    up: migration_20261129_110000_customer_notification_targets.up,
    down: migration_20261129_110000_customer_notification_targets.down,
    name: "20261129_110000_customer_notification_targets",
  },
  {
    up: migration_20261204_120000_provider_capabilities.up,
    down: migration_20261204_120000_provider_capabilities.down,
    name: "20261204_120000_provider_capabilities",
  },
  {
    up: migration_20261204_150000_capability_operations.up,
    down: migration_20261204_150000_capability_operations.down,
    name: "20261204_150000_capability_operations",
  },
  {
    up: migration_20261205_090000_catalog_versions.up,
    down: migration_20261205_090000_catalog_versions.down,
    name: "20261205_090000_catalog_versions",
  },
  {
    up: migration_20261205_110000_catalog_version_events.up,
    down: migration_20261205_110000_catalog_version_events.down,
    name: "20261205_110000_catalog_version_events",
  },
  {
    up: migration_20261205_140000_catalog_version_retirement.up,
    down: migration_20261205_140000_catalog_version_retirement.down,
    name: "20261205_140000_catalog_version_retirement",
  },
  {
    up: migration_20261205_160000_catalog_version_approval.up,
    down: migration_20261205_160000_catalog_version_approval.down,
    name: "20261205_160000_catalog_version_approval",
  },
  {
    up: migration_20261209_080026_quote_v3_public_storage.up,
    down: migration_20261209_080026_quote_v3_public_storage.down,
    name: "20261209_080026_quote_v3_public_storage",
  },
  {
    up: migration_20261209_110000_quote_v3_cost_storage.up,
    down: migration_20261209_110000_quote_v3_cost_storage.down,
    name: "20261209_110000_quote_v3_cost_storage",
  },
  {
    up: migration_20261209_140000_quote_v3_evidence.up,
    down: migration_20261209_140000_quote_v3_evidence.down,
    name: "20261209_140000_quote_v3_evidence",
  },
  {
    up: migration_20261212_040000_quote_v3_lifecycle_reasons.up,
    down: migration_20261212_040000_quote_v3_lifecycle_reasons.down,
    name: "20261212_040000_quote_v3_lifecycle_reasons",
  },
  {
    up: migration_20261215_153500_delivery_storage.up,
    down: migration_20261215_153500_delivery_storage.down,
    name: "20261215_153500_delivery_storage",
  },
  {
    up: migration_20261216_120000_delivery_parent.up,
    down: migration_20261216_120000_delivery_parent.down,
    name: "20261216_120000_delivery_parent",
  },
  {
    up: migration_20261216_210000_delivery_resources.up,
    down: migration_20261216_210000_delivery_resources.down,
    name: "20261216_210000_delivery_resources",
  },
  {
    up: migration_20261217_060000_delivery_execution.up,
    down: migration_20261217_060000_delivery_execution.down,
    name: "20261217_060000_delivery_execution",
  },
  {
    up: migration_20261217_080000_delivery_decisions.up,
    down: migration_20261217_080000_delivery_decisions.down,
    name: "20261217_080000_delivery_decisions",
  },
  {
    up: migration_20261217_120000_delivery_amendments.up,
    down: migration_20261217_120000_delivery_amendments.down,
    name: "20261217_120000_delivery_amendments",
  },
  {
    up: migration_20261217_160000_delivery_amendment_confirm.up,
    down: migration_20261217_160000_delivery_amendment_confirm.down,
    name: "20261217_160000_delivery_amendment_confirm",
  },
  {
    up: migration_20261220_080000_finance_core.up,
    down: migration_20261220_080000_finance_core.down,
    name: "20261220_080000_finance_core",
  },
  {
    up: migration_20261220_100000_finance_identity.up,
    down: migration_20261220_100000_finance_identity.down,
    name: "20261220_100000_finance_identity",
  },
  {
    up: migration_20261220_120000_finance_grants.up,
    down: migration_20261220_120000_finance_grants.down,
    name: "20261220_120000_finance_grants",
  },
  {
    up: migration_20261220_140000_finance_terms.up,
    down: migration_20261220_140000_finance_terms.down,
    name: "20261220_140000_finance_terms",
  },
  {
    up: migration_20261220_160000_finance_confirm.up,
    down: migration_20261220_160000_finance_confirm.down,
    name: "20261220_160000_finance_confirm",
  },
  {
    up: migration_20261220_180000_finance_payments.up,
    down: migration_20261220_180000_finance_payments.down,
    name: "20261220_180000_finance_payments",
  },
  {
    up: migration_20261220_200000_finance_allocations.up,
    down: migration_20261220_200000_finance_allocations.down,
    name: "20261220_200000_finance_allocations",
  },
  {
    up: migration_20261220_220000_finance_adjustments.up,
    down: migration_20261220_220000_finance_adjustments.down,
    name: "20261220_220000_finance_adjustments",
  },
  {
    up: migration_20261220_230000_finance_amendments.up,
    down: migration_20261220_230000_finance_amendments.down,
    name: "20261220_230000_finance_amendments",
  },
  {
    up: migration_20261221_080000_finance_transfers.up,
    down: migration_20261221_080000_finance_transfers.down,
    name: "20261221_080000_finance_transfers",
  },
  {
    up: migration_20261221_120000_finance_reconciliation.up,
    down: migration_20261221_120000_finance_reconciliation.down,
    name: "20261221_120000_finance_reconciliation",
  },
  {
    up: migration_20261223_210000_finance_outflows.up,
    down: migration_20261223_210000_finance_outflows.down,
    name: "20261223_210000_finance_outflows",
  },
  {
    up: migration_20261225_200000_finance_refund_reversals.up,
    down: migration_20261225_200000_finance_refund_reversals.down,
    name: "20261225_200000_finance_refund_reversals",
  },
  {
    up: migration_20261225_223000_finance_service_evidence.up,
    down: migration_20261225_223000_finance_service_evidence.down,
    name: "20261225_223000_finance_service_evidence",
  },
  {
    up: migration_20261226_073000_finance_commission.up,
    down: migration_20261226_073000_finance_commission.down,
    name: "20261226_073000_finance_commission",
  },
  {
    up: migration_20261226_143000_finance_outflow_day.up,
    down: migration_20261226_143000_finance_outflow_day.down,
    name: "20261226_143000_finance_outflow_day",
  },
];
import * as migration_20261120_110000_subscription_campaign_drafts from "./20261120_110000_subscription_campaign_drafts";
import * as migration_20261120_130000_subscription_campaign_checks from "./20261120_130000_subscription_campaign_checks";
