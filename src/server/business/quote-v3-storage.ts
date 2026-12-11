import { APIError, type Payload, type PayloadRequest } from "payload";
import { validateQuoteV3Stored, quoteV3Integer, quoteV3Text } from "../../lib/quote-v3-contract";
import { quoteV3StorageSession } from "../../cms/business/quote-v3-trusted";
import { validateQuoteV3PrivateBundle } from "../../lib/quote-v3-protocol";

export async function reserveQuoteV3ID(p: Payload, req: PayloadRequest): Promise<number> {
  const db = await quoteV3StorageSession(p, req);
  const result = await db.execute(
    "SELECT set_config('hua.quote_v3_reserved_id'," +
      "nextval(pg_get_serial_sequence('service_quotes','id'))::text,true) AS id",
  );
  return quoteV3Integer(2147483647)(Number(result.rows[0].id));
}
export async function insertQuoteV3Stored(
  p: Payload,
  req: PayloadRequest,
  input: unknown,
  metadata: { createdBy: number; dedupe: string; aiTask?: number },
) {
  const db = await quoteV3StorageSession(p, req);
  const quote = validateQuoteV3Stored(input);
  const { id, ...data } = quote;
  const createdBy = quoteV3Integer(2147483647)(metadata.createdBy);
  const dedupe = quoteV3Text(200)(metadata.dedupe);
  await db.execute("SELECT set_config('hua.quote_v3_write','on',true)");
  const row = await p.db.create({
    collection: "service-quotes",
    customID: id,
    data: {
      ...data,
      createdBy,
      dedupe,
      status: "draft",
      internalCostMinor: null,
      aiTask: metadata.aiTask === undefined ? null : quoteV3Integer(2147483647)(metadata.aiTask),
    },
    req,
  });
  const saved = validateQuoteV3Stored(row);
  if (JSON.stringify(saved) !== JSON.stringify(quote))
    throw new APIError("格式3存储读回不一致", 503);
  return saved;
}
export async function readQuoteV3Stored(p: Payload, req: PayloadRequest, value: number) {
  await quoteV3StorageSession(p, req);
  const id = quoteV3Integer(2147483647)(value);
  const row = await p.db.findOne({
    collection: "service-quotes",
    where: { id: { equals: id } },
    req,
  });
  return validateQuoteV3Stored(row);
}
export async function insertQuoteV3CatalogLinks(p: Payload, req: PayloadRequest, input: unknown) {
  const db = await quoteV3StorageSession(p, req);
  const bundle = validateQuoteV3PrivateBundle(input);
  if (
    JSON.stringify(await readQuoteV3Stored(p, req, bundle.quote.id)) !==
    JSON.stringify(bundle.quote)
  )
    throw new APIError("目录引用合同不一致", 503);
  const ids = [];
  for (const line of bundle.lines) {
    const r = line.reference;
    await db.execute("SELECT set_config('hua.quote_v3_link','on',true)");
    const row = await p.db.create({
      collection: "service-quote-catalog-links",
      req,
      data: {
        quote: bundle.quote.id,
        lineId: line.lineId,
        team: bundle.teamID,
        price: r.priceID,
        capability: r.capabilityID,
        staff: r.subjectType === "staff" ? r.subjectID : null,
        provider: r.subjectType === "provider" ? r.subjectID : null,
        definition: r,
      },
    });
    ids.push(row.id);
  }
  return ids;
}
