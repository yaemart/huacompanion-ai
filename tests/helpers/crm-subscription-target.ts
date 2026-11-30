import { assertCrmTarget } from "../../scripts/lib/crm-test-target.mjs";
/** Same dedicated cluster guard as CRM; subscription runner creates this random database. */
export function isCrmSubscriptionTarget(
  url: URL,
  connectionEnv: Record<string, string | undefined> = process.env,
) {
  if (
    process.env.HUA_CRM_ISOLATED !== "true" ||
    !/^\/hua_subscriptions_[a-f0-9]{32}$/.test(url.pathname)
  )
    return false;
  const guarded = new URL(url);
  guarded.pathname = guarded.pathname.replace("hua_subscriptions_", "hua_crm_test_");
  assertCrmTarget(guarded.toString(), connectionEnv);
  return true;
}
