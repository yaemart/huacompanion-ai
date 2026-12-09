import { APIError, type Payload, type PayloadRequest } from "payload";
import { validateQuoteV3PrivateBundle } from "../../lib/quote-v3-protocol";
import { quoteV3StorageSession } from "../../cms/business/quote-v3-trusted";
import { quoteV3CostDefinition } from "../../cms/business/quote-v3-private-guards";
import { readQuoteV3Stored } from "./quote-v3-storage";

export async function insertQuoteV3Costs(p: Payload, req: PayloadRequest, input: unknown) {
  const db = await quoteV3StorageSession(p, req);
  const bundle = validateQuoteV3PrivateBundle(input);
  if (
    JSON.stringify(await readQuoteV3Stored(p, req, bundle.quote.id)) !==
    JSON.stringify(bundle.quote)
  )
    throw new APIError("成本快照合同不一致", 503);
  const ids = [];
  for (const [index, line] of bundle.lines.entries()) {
    const definition = await quoteV3CostDefinition(p, req, bundle, index);
    await db.execute("SELECT set_config('hua.quote_v3_cost','on',true)");
    const row = await p.db.create({
      collection: "service-quote-cost-snapshots",
      req,
      data: {
        quote: bundle.quote.id,
        lineId: line.lineId,
        costVersion: line.cost.costVersion,
        snapshot: line.cost,
        definition,
      },
    });
    ids.push(row.id);
  }
  return ids;
}
