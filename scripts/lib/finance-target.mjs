// Keep the runner allowlist and server purpose check in sync.
export const financeModes = Object.freeze([
  "finance-storage",
  "finance-identity",
  "finance-grants",
  "finance-terms",
  "finance-confirm",
  "finance-payments",
  "finance-allocate",
  "finance-corrections",
  "finance-amendment",
  "finance-transfer",
  "finance-gate",
  "finance-read",
  "finance-http",
  "finance-staff-ui",
  "finance-desk",
  "finance-customer-ui",
  "finance-restore",
  "finance-acceptance",
  "finance-outflow-storage",
  "finance-outflow-read",
  "finance-outflow-access",
  "finance-refund-plan",
  "finance-refund-holds",
  "finance-refund-attempts",
  "finance-refund-reversal",
  "finance-supplier-payable",
  "finance-remittance",
  "finance-commission",
  "finance-settlement",
  "finance-outflow-day",
  "finance-outflow-http",
  "finance-outflow-desk",
  "finance-outflow-customer",
  "finance-outflow-acceptance",
  "finance-operating-storage",
  "finance-operating-access",
  "finance-operating-time",
  "finance-operating-cost",
]);

export function financeRunID() {
  const env = process.env;
  const run = env.HUA_FINANCE_STORAGE_RUN_ID;
  if (
    !financeModes.includes(env.HUA_FINANCE_PURPOSE ?? "") ||
    env.HUA_FINANCE_SOURCE !== "ledger" ||
    !run ||
    !/^[a-f0-9]{32}$/.test(run) ||
    run !== env.HUA_DELIVERY_STORAGE_RUN_ID ||
    run !== env.HUA_QUOTE_SNAPSHOT_RUN_ID ||
    run !== env.HUA_CRM_RESTORE_RUN_ID
  )
    throw Error("Finance purpose rejected");
  return run;
}
