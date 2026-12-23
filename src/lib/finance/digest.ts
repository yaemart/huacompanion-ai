import { createHash } from "node:crypto";
import { quoteV3Digest, quoteV3Record } from "../quote-v3-contract.ts";
import { parseCustomerFunds, parseFinance, parseSafeReceipt } from "./protocol.ts";
import { parseTerms } from "./terms.ts";
import { parseOutflow, parseOutflowReceipt } from "./outflow-protocol.ts";
import type {
  FinanceCommand,
  CustomerFundsCommand,
  ReceiptFields,
  OutflowCommand,
  OutflowReceipt,
} from "./types.ts";

type Command = FinanceCommand | CustomerFundsCommand;

// Only encode fresh schema-ordered records, never caller-owned JSON or computed properties.
function hash(domain: string, value: unknown) {
  return createHash("sha256")
    .update(domain)
    .update("\0")
    .update(JSON.stringify(value))
    .digest("hex");
}
export function digestTerms(value: unknown): string {
  return hash("finance-terms-v1", parseTerms(value));
}

function outflowIntent(cmd: OutflowCommand) {
  const actor = "expectedCustomerID" in cmd ? "customer" : "staff";
  return hash(`${cmd.protocol}/${actor}/${cmd.action}`, cmd);
}

export function digestOutflow(cmd: OutflowCommand): string {
  return outflowIntent(parseOutflow(cmd));
}

export function digestOutflowReceipt(
  cmd: OutflowCommand,
  receipt: OutflowReceipt,
  factDigest: string,
): string {
  const input = parseOutflow(cmd);
  const result = parseOutflowReceipt(receipt);
  if (
    result.action !== input.action ||
    result.operationKey !== input.operationKey ||
    (input.objectID !== null && result.objectID !== input.objectID)
  )
    throw new Error("Outflow receipt does not match intent");
  return hash(`${input.protocol}/receipt`, {
    commandDigest: outflowIntent(input),
    result,
    factDigest: quoteV3Digest(factDigest),
  });
}

function canonical(cmd: Command) {
  return Object.hasOwn(quoteV3Record(cmd), "expectedCustomerID")
    ? parseCustomerFunds(cmd)
    : parseFinance(cmd);
}
function intent(cmd: Command) {
  return "expectedCustomerID" in cmd
    ? hash("finance-v1/customer", cmd)
    : hash("finance-v1/staff", cmd);
}
export function digestCommand(cmd: Command): string {
  return intent(canonical(cmd));
}

// Input for server-side signing only. A digest alone is not an authenticated receipt.
export function digestReceipt(cmd: Command, receipt: ReceiptFields, factDigest: string): string {
  const input = canonical(cmd);
  const result = parseSafeReceipt(receipt);
  if (result.action !== input.action || result.operationKey !== input.operationKey) {
    throw new Error("Finance receipt does not match intent");
  }
  return hash("finance-v1/receipt", {
    commandDigest: intent(input),
    result,
    factDigest: quoteV3Digest(factDigest),
  });
}
