import {
  quoteV3Choice as choice,
  quoteV3Digest as digest,
  quoteV3Integer as integer,
  quoteV3Literal as literal,
  quoteV3Shape as shape,
  quoteV3UUID as uuid,
  validateQuoteV3Stored,
} from "./quote-v3-contract.ts";

export const itemizationStates = ["pending", "itemized", "needs-review"] as const;
export type ItemizationState = (typeof itemizationStates)[number];

const id = integer(2147483647);
const originFields = {
  caseID: id,
  quoteID: id,
  quoteRevision: integer(),
  contractFingerprint: digest,
};
type Origin = {
  caseID: number;
  quoteID: number;
  quoteRevision: number;
  contractFingerprint: string;
};

const readCommand = shape({
  protocol: literal("delivery-itemize-v1"),
  ...originFields,
  expectedCaseRevision: integer(),
  expectedActorID: id,
  operationKey: uuid,
});

export type ItemizeCommand = ReturnType<typeof readCommand>;

export function parseItemizeCommand(raw: unknown): ItemizeCommand {
  try {
    return readCommand(raw);
  } catch {
    throw new Error("Invalid delivery itemization command");
  }
}

const accepted = shape({ status: literal("accepted") }, true);
const readSource = shape({
  caseID: id,
  acceptedQuoteID: id,
  quote(value: unknown) {
    accepted(value);
    return validateQuoteV3Stored(value);
  },
  confirmation: shape({ ...originFields, action: literal("confirm"), eventID: id }),
});

const readBatch = shape({ ...originFields, id, confirmationEventID: id });
const readBinding = shape({
  ...originFields,
  batchID: id,
  itemID: id,
  lineId: uuid,
  quantity: integer(10000),
  unit: choice(["per-action", "per-hour"] as const),
});

function readRows(value: unknown) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype)
    throw new Error("Invalid delivery bindings");
  const count = integer(30, 0)(value.length);
  if (Reflect.ownKeys(value).length !== count + 1) throw new Error("Invalid delivery bindings");
  const rows: ReturnType<typeof readBinding>[] = [];
  for (let i = 0; i < count; i++) {
    const field = Object.getOwnPropertyDescriptor(value, String(i));
    if (!field?.enumerable || !("value" in field)) throw new Error("Invalid delivery binding");
    rows.push(readBinding(field.value));
  }
  return rows;
}

const readBindings = shape({
  batch: (value: unknown) => (value === null ? null : readBatch(value)),
  rows: readRows,
});

function sameOrigin(a: Origin, b: Origin) {
  return (
    a.caseID === b.caseID &&
    a.quoteID === b.quoteID &&
    a.quoteRevision === b.quoteRevision &&
    a.contractFingerprint === b.contractFingerprint
  );
}

/**
 * Classify original itemization only. The caller supplies the current case pointer, the stored
 * quote, the identity of its verified signed confirmation, and all original batch bindings.
 * This pure comparison cannot authenticate a receipt or authorize an actor.
 */
export function classifyItemization(source: unknown, bindings: unknown): ItemizationState {
  try {
    const { caseID, acceptedQuoteID, quote, confirmation } = readSource(source);
    const origin = {
      caseID: quote.serviceCase,
      quoteID: quote.id,
      quoteRevision: quote.revision,
      contractFingerprint: quote.contractFingerprint,
    };
    if (
      caseID !== origin.caseID ||
      acceptedQuoteID !== origin.quoteID ||
      !sameOrigin(confirmation, origin)
    )
      return "needs-review";

    const { batch, rows } = readBindings(bindings);
    if (!batch) return rows.length === 0 ? "pending" : "needs-review";
    if (
      !sameOrigin(batch, origin) ||
      batch.confirmationEventID !== confirmation.eventID ||
      rows.length !== quote.lines.length
    )
      return "needs-review";

    const remaining = new Map(quote.lines.map((line) => [line.lineId, line]));
    const itemIDs = new Set<number>();
    for (const row of rows) {
      const line = remaining.get(row.lineId);
      if (
        !line ||
        row.batchID !== batch.id ||
        !sameOrigin(row, origin) ||
        itemIDs.has(row.itemID) ||
        row.quantity !== line.quantity ||
        row.unit !== line.unit
      )
        return "needs-review";
      remaining.delete(row.lineId);
      itemIDs.add(row.itemID);
    }
    return "itemized";
  } catch {
    return "needs-review";
  }
}
