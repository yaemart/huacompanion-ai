import { verifyItemizationBinding } from "../finance/binding";
import { deliveryContext } from "./resource-transaction";
import { createHash } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { CrmError } from "../../lib/crm";
import { parseItemizeCommand, type ItemizeCommand } from "../../lib/delivery-contract";
import { validateQuoteV3Stored, quoteV3Integer } from "../../lib/quote-v3-contract";
import type { QuoteV3Stored } from "../../lib/quote-v3-types";
import { currentNativeActor, type CrmActor } from "../crm/access";
import { requireAccessTarget } from "../customer/access-auth";
import { quoteCatalogContext } from "../business/quote-v3-catalog";
import { verifyQuoteV3ReviewProof } from "../business/quote-v3-revalidate";
import { executeSQL } from "../db-types";
import { deliveryEvidence } from "./pending-evidence";
import { readDeliveryReceiptInTransaction, withDeliveryTransaction } from "./transaction";

const id = quoteV3Integer(2147483647);

async function insertBatch(
  p: Payload,
  req: PayloadRequest,
  q: QuoteV3Stored,
  confirmation: number,
  staff: number,
) {
  const session = await req.transactionID!;
  const insert = async (statement: ReturnType<typeof sql>) =>
    id((await executeSQL(p, session, statement)).rows[0].id);
  const batchID = await insert(sql`INSERT INTO delivery_batches
    (service_case_id,quote_id,quote_revision,contract_fingerprint,confirmation_event_id)
    VALUES(${q.serviceCase},${q.id},${q.revision},${q.contractFingerprint},${confirmation}) RETURNING id`);
  for (const line of q.lines) {
    await executeSQL(
      p,
      session,
      sql`
      WITH item AS (
        INSERT INTO delivery_items(batch_id,service_case_id,quote_id,line_id,quantity,unit)
        VALUES(${batchID},${q.serviceCase},${q.id},${line.lineId},${line.quantity},${line.unit})
        RETURNING id,batch_id,service_case_id,quote_id,line_id
      )
      INSERT INTO delivery_bindings(item_id,batch_id,service_case_id,quote_id,line_id,quote_revision,contract_fingerprint)
      SELECT id,batch_id,service_case_id,quote_id,line_id,${q.revision},${q.contractFingerprint} FROM item`,
    );
  }
  const eventID =
    await insert(sql`INSERT INTO delivery_events(batch_id,service_case_id,staff_id,action)
    VALUES(${batchID},${q.serviceCase},${staff},'itemize') RETURNING id`);
  return { batchID, eventID };
}

export async function itemizeConfirmedQuote(p: Payload, user: CrmActor, raw: unknown) {
  let cmd: ItemizeCommand;
  try {
    cmd = parseItemizeCommand(raw);
  } catch {
    throw new CrmError("请核对建项请求", 400);
  }
  const identity = {
    caseID: cmd.caseID,
    actorKind: "staff" as const,
    actorID: cmd.expectedActorID,
    operationKey: cmd.operationKey,
    inputDigest: createHash("sha256").update(JSON.stringify(cmd)).digest("hex"),
  };
  return withDeliveryTransaction(p, identity, async (req) => {
    const actor = await currentNativeActor(p, user, req);
    if (actor.id !== cmd.expectedActorID) throw new CrmError("请重新核对账号", 403);
    const target = { kind: "service-case" as const, id: cmd.caseID };
    await requireAccessTarget(p, actor, target, req);
    const prior = await readDeliveryReceiptInTransaction(p, req, identity);
    if (prior) return { existing: prior };

    // Lock the actual parent before re-reading scope and revision, including against direct CMS edits.
    const session = await req.transactionID!;
    const locked = await executeSQL(
      p,
      session,
      sql`
      SELECT c.id,i.owner_id FROM service_cases c JOIN inquiries i ON i.id=c.inquiry_id
      WHERE c.id=${cmd.caseID} FOR UPDATE OF c,i`,
    );
    const scope = await quoteCatalogContext(p, user, cmd, req, true);
    if (locked.rows[0]?.owner_id !== actor.id) throw new CrmError("仅当前负责人可建项", 403);
    const c = await p.findByID({ collection: "service-cases", id: cmd.caseID, depth: 0, req });
    if (c.acceptedQuote !== cmd.quoteID) throw new CrmError("请重新核对确认报价", 409);
    await executeSQL(
      p,
      session,
      sql`SELECT id FROM service_quotes WHERE id=${cmd.quoteID} FOR UPDATE`,
    );
    const evidence = await deliveryEvidence(p, req, [c]);
    if (evidence.unverifiable.has(c.id)) throw new CrmError("无法核实交付证明", 503);
    const source = evidence.sources.get(c.id);
    if (
      !source ||
      source.quote.reviewStatus !== "approved" ||
      source.quote.revision !== cmd.quoteRevision ||
      source.quote.contractFingerprint !== cmd.contractFingerprint
    )
      throw new CrmError("请重新核对确认依据和建项记录", 409);
    // Verify the signed original bundle (including line references), without repricing retired contracts.
    await verifyQuoteV3ReviewProof(p, user, req, scope, cmd.quoteID);
    await verifyItemizationBinding(
      await deliveryContext(p, req),
      cmd.quoteID,
      source.confirmationEventID,
    );
    if (source.existing) return { alternate: source.existing };
    return insertBatch(
      p,
      req,
      validateQuoteV3Stored(source.quote),
      source.confirmationEventID,
      actor.id,
    );
  });
}
