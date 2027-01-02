import { createHash } from "node:crypto";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { CrmError } from "../../lib/crm";
import { parseAnchor, parseSource } from "../../lib/operating/basis";
import type { Anchor, Cut, Source } from "../../lib/operating/types";
import { catalogInstant } from "../../lib/quote-time";
import { digest, integer, shape, uuid } from "../../lib/quote-v3-fields";
import type { CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { grantAdministrator, service } from "../finance/grants";
import { signedOutflows } from "../finance/outflow-history";
import { financeStorage } from "../finance/storage";
import { checkOperatingVersion, requireStorageRehearsal } from "./schema";

export type Context = { p: Payload; user: CrmActor; readOnly?: boolean };
export type Tx = DeliveryContext & { teamID: number; actorID: number };
export type Entry = { operationKey: string; source: Source; anchor: Anchor; cut: Cut };
export type Receipt = {
  operationKey: string;
  inputDigest: string;
  eventID: number;
  resultVersion: number;
};

// Storage rehearsal only. No client route or delegation to other actors.
// Per-action operating grants are a separate release.
export async function withOperatingTx<T>(ctx: Context, run: (tx: Tx) => Promise<T>): Promise<T> {
  requireStorageRehearsal();
  const { p, user, readOnly = false } = ctx;
  return financeStorage(p, readOnly, async (db) => {
    await checkOperatingVersion(db, !readOnly);
    const scope = await grantAdministrator(db, user);
    if (scope.provider !== null) throw new CrmError("经营主体不可用", 403);
    if (!readOnly) {
      await db.query(sql`SELECT set_config('hua.operating_team',${String(scope.team)},true),
        set_config('hua.operating_actor',${String(scope.id)},true)`);
    }
    const result = await run({ ...db, teamID: scope.team, actorID: scope.id });
    const current = await grantAdministrator(db, user);
    if (
      current.id !== scope.id ||
      current.team !== scope.team ||
      current.person !== scope.person ||
      current.provider !== null
    ) {
      throw new CrmError("经营身份已变化", 403);
    }
    await checkOperatingVersion(db, !readOnly);
    return result;
  });
}

const parseEntry = shape({
  operationKey: uuid,
  source: parseSource,
  anchor: parseAnchor,
  cut: shape({
    asOf: catalogInstant,
    upperBounds: shape({ "finance-outflow": integer(2147483647) }),
    rulesDigest: digest,
  }),
});

// Only source references are stored. No amounts, customer details or changes
// to the source ledger. New anchor types require their own ownership checks.
export async function appendOperating(tx: Tx, raw: Entry): Promise<Receipt> {
  requireStorageRehearsal();
  if (tx.readOnly) throw new CrmError("经营盘点只读", 403);
  const input = parseEntry(raw);
  const { operationKey, source, anchor, cut } = input;
  const through = cut.upperBounds["finance-outflow"];
  if (source.sourceType !== "finance-outflow" || anchor.kind !== "case" || source.event > through) {
    throw new CrmError("经营来源或截止点不符", 400);
  }
  await service(tx, anchor.caseID, tx.teamID);
  const verified = await signedOutflows(tx, anchor.caseID);
  if (!verified.some((fact) => fact.event === source.event)) {
    throw new CrmError("经营来源无法核实", 503);
  }
  const inputDigest = createHash("sha256").update(JSON.stringify(input)).digest("hex");
  const { query, actorID, teamID } = tx;
  const previous =
    await query(sql`SELECT input_digest,event_id,result_version FROM operating.receipts
    WHERE actor_id=${actorID} AND team_id=${teamID} AND operation_key=${operationKey}`);
  if (previous.rows.length) {
    const row = previous.rows[0];
    if (row.input_digest !== inputDigest) throw new CrmError("经营请求原键与内容不一致", 409);
    return {
      operationKey,
      inputDigest,
      eventID: Number(row.event_id),
      resultVersion: Number(row.result_version),
    };
  }
  const result = await query(sql`INSERT INTO operating.events
    (team_id,actor_id,operation_key,input_digest,source_type,source_event,purpose,source_version,
     case_id,cutoff,source_upper,rules_digest)
    VALUES (${teamID},${actorID},${operationKey},${inputDigest},${source.sourceType},
      ${source.event},${source.purpose},${source.version},${anchor.caseID},${cut.asOf},
      ${through},${cut.rulesDigest}) RETURNING id`);
  const eventID = Number(result.rows[0].id);
  const binding = sql`${eventID},${teamID},${actorID},${operationKey},${inputDigest}`;
  await query(sql`INSERT INTO operating.receipts
    (event_id,team_id,actor_id,operation_key,input_digest,result_version) VALUES (${binding},1)`);
  await query(sql`INSERT INTO operating.audit
    (event_id,team_id,actor_id,operation_key,input_digest) VALUES (${binding})`);
  return { operationKey, inputDigest, eventID, resultVersion: 1 };
}
