import { requiresTerms } from "../finance/terms-scope";
import type { Payload, PayloadRequest } from "payload";
import { sql } from "@payloadcms/db-postgres";
import { ContentError } from "../content/service";
import { executeSQL } from "../db-types";

export function assertLegacyQuoteProtocol(quote: { lineFormat?: number | null }) {
  if (quote.lineFormat === 3) throw new ContentError("格式3报价需要新的确认协议", 409);
}

export async function assertLegacyCaseWritable(
  p: Payload,
  caseID: number,
  req: Partial<PayloadRequest>,
) {
  const id = await req.transactionID;
  if (!id) throw new ContentError("旧写需要既有服务单锁", 503);
  const held = await executeSQL(
    p,
    id,
    sql`
    SELECT current_setting('transaction_read_only') ro,count(*)::int n FROM pg_locks
    WHERE locktype='advisory' AND pid=pg_backend_pid() AND granted AND mode='ExclusiveLock'
      AND classid=0 AND objsubid=1 AND objid=726281`,
  );
  if (held.rows[0].n !== 1 || held.rows[0].ro !== "off")
    throw new ContentError("旧写需要既有服务单锁", 503);
  const quote = await p.db.findOne({
    collection: "service-quotes",
    where: { and: [{ serviceCase: { equals: caseID } }, { lineFormat: { equals: 3 } }] },
    select: { id: true },
    req,
  });
  if (quote || (await requiresTerms(p, req, caseID)))
    throw new ContentError("此服务单已进入格式3，请使用新报价协议", 409);
}
