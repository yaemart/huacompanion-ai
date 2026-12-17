import { createHmac } from "node:crypto";
import type { Payload, PayloadRequest } from "payload";
import { QuoteV3CommitUnknown } from "../business/quote-v3-transaction";
import { deliveryWrite, readDeliveryTransaction, DeliveryCommitUnknown } from "./transaction";

export function decisionSeal(p: Payload, domain: string, values: unknown[]) {
  return createHmac("sha256", p.secret)
    .update(JSON.stringify(["delivery-decision-v1", domain, ...values]))
    .digest("hex");
}

// Authorize both initial execution and independent post-commit receipt lookup.
export async function decisionWrite<C, T>(
  p: Payload,
  authorize: (req: PayloadRequest, readOnly: boolean) => Promise<C>,
  receipt: (ctx: C) => Promise<T | null>,
  apply: (ctx: C) => Promise<void>,
) {
  try {
    const replay = await deliveryWrite(p, async (req) => {
      const ctx = await authorize(req, false);
      const old = await receipt(ctx);
      if (old) return old;
      await apply(ctx);
      return null;
    });
    if (replay) return replay;
  } catch (error) {
    if (!(error instanceof QuoteV3CommitUnknown)) throw error;
  }
  try {
    const value = await readDeliveryTransaction(p, async (req) =>
      receipt(await authorize(req, true)),
    );
    if (value) return value;
  } catch {
    // Never report a confirmed outcome without a verified receipt.
  }
  throw new DeliveryCommitUnknown();
}
