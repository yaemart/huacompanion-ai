import type { parseOutflow, parseOutflowReceipt, safeOutflowReceipt } from "./outflow-protocol.ts";
import type {
  parseFinance,
  parseCustomerFunds,
  parseSafeReceipt,
  financeReceipt,
  customerReceipt,
} from "./protocol.ts";

// Derive each discriminated union from the same closed schemas used at the boundary.
export type FinanceCommand = ReturnType<typeof parseFinance>;
export type CustomerFundsCommand = ReturnType<typeof parseCustomerFunds>;
export type ReceiptFields = ReturnType<typeof parseSafeReceipt>;
export type SafeReceipt = FinanceReceipt | CustomerReceipt;
export type FinanceReceipt = ReturnType<typeof financeReceipt>;
export type CustomerReceipt = ReturnType<typeof customerReceipt>;

export type VerifyPayment = Extract<FinanceCommand, { action: "verify-payment" }>;
export type Allocate = Extract<FinanceCommand, { action: "allocate" }>;
export type Correction = Extract<
  FinanceCommand,
  { action: "request-correction" | "review-correction" }
>;
export type TransferConsent = Extract<CustomerFundsCommand, { action: "authorize-transfer" }>;
export type Transfer = Extract<FinanceCommand, { action: "transfer" }>;
export type Reconcile = Extract<FinanceCommand, { action: "reconcile" }>;

export type OutflowCommand = ReturnType<typeof parseOutflow>;
export type OutflowReceipt = ReturnType<typeof parseOutflowReceipt>;
export type SafeOutflowReceipt = ReturnType<typeof safeOutflowReceipt>;
