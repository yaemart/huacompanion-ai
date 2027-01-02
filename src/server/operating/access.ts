import { sql } from "@payloadcms/db-postgres";
import { isAdmin, isFinance, isManager, isOperator, relationID } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { choice, integer, record, shape, uuid } from "../../lib/quote-v3-fields";
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import { requireBoundGrant } from "../finance/grants";
import { assertFinanceOwner, financeStorage } from "../finance/storage";
import { capabilities, checkAccessSchema } from "./access-schema";
import { checkOperatingVersion } from "./schema";
import type { Context, Tx } from "./store";

export type Capability = (typeof capabilities)[number];
export type Action = {
  kind: Capability;
  caseID: number;
  clientID: number;
  payerRef: string;
  version: number;
  requestID?: string;
};
export type Scope = Readonly<
  Action & {
    actorID: number;
    teamID: number;
    financeGrantID: number | null;
  }
>;

const id = integer(2147483647);
const fields = {
  kind: choice(capabilities),
  caseID: id,
  clientID: id,
  payerRef: uuid,
  version: id,
};
function parse(input: unknown): Action {
  try {
    const raw = record(input);
    const read = raw.kind === "approve" ? shape({ ...fields, requestID: uuid }) : shape(fields);
    return Object.freeze(read(raw));
  } catch {
    throw new CrmError("经营授权参数无效", 400);
  }
}
const unavailable = () => new CrmError("经营范围不可用", 404);
const forbidden = () => new CrmError("缺少经营动作权限", 403);

function canAct(actor: CrmActor, kind: Capability) {
  switch (kind) {
    case "record-time":
      return isOperator(actor);
    case "approve":
    case "correct-attribution":
      return isManager(actor);
    case "reconcile":
      return isFinance(actor);
    case "export":
      return isAdmin(actor) || isFinance(actor);
    case "summary":
    case "detail":
    case "record-expense":
      return isManager(actor) || isFinance(actor);
  }
}

function readAction(kind: Capability) {
  return kind === "summary" || kind === "detail" || kind === "export" || kind === "reconcile";
}

// The caller cannot supply a staff ID or the author of the proposed rate.
// A verified operating assignment identifies a single case and payer. Never
// infer a payer from a contact, a customer login or a matching team alone.
export async function requireOperatingScope(tx: Tx, ctx: Context, action: Action): Promise<Scope> {
  const input = parse(action);
  if (tx.p !== ctx.p) throw unavailable();
  await assertFinanceOwner(tx);
  await checkOperatingVersion(tx, !tx.readOnly);
  await checkAccessSchema(tx);
  const actor = await recheckNativeStaff(ctx.p, ctx.user, tx.req);
  const { kind, caseID, clientID, payerRef, version } = input;
  const { actorID, teamID } = tx;
  if (actor.active !== true || actor.id !== actorID || relationID(actor.team) !== teamID)
    throw unavailable();
  if (!canAct(actor, kind) || ((tx.readOnly || ctx.readOnly) && !readAction(kind)))
    throw forbidden();

  // The immediate revocation FK takes KEY SHARE on this row. A writer
  // holds UPDATE until commit, then checks revocations in a new READ
  // COMMITTED statement in case another connection won the lock first.
  if (!tx.readOnly) {
    const locked = await tx.query(sql`SELECT id FROM operating_access.grants
      WHERE id=${version} AND staff_id=${actorID} AND team_id=${teamID}
       AND case_id=${caseID} AND client_id=${clientID} AND payer_ref=${payerRef} AND action=${kind}
      FOR UPDATE`);
    if (locked.rows.length !== 1) throw unavailable();
  }
  const { rows } =
    await tx.query(sql`SELECT b.person_id,g.finance_grant_id FROM operating_access.grants g
 JOIN public.finance_roster r ON r.staff_id=g.staff_id AND r.team_id=g.team_id AND r.provider_id IS NULL
 JOIN public.finance_staff_bindings b ON b.staff_id=r.staff_id AND b.person_id=r.person_id AND b.roster_ref=r.roster_ref
 JOIN public.service_cases c ON c.id=g.case_id
 JOIN public.inquiries i ON i.id=c.inquiry_id AND i.team_id=g.team_id
 JOIN public.crm_inquiry_links l ON l.inquiry_id=i.id AND l.active AND l.client_id=g.client_id
 JOIN public.crm_clients d ON d.id=g.client_id AND d.team_id=g.team_id AND d.status='active'
 WHERE g.id=${version} AND g.staff_id=${actorID} AND g.team_id=${teamID}
  AND g.action=${kind} AND g.case_id=${caseID} AND g.client_id=${clientID} AND g.payer_ref=${payerRef}
  AND NOT EXISTS(SELECT FROM operating_access.revocations WHERE grant_id=g.id)
  ${isManager(actor) || kind !== "record-time" ? sql`` : sql`AND i.owner_id=g.staff_id AND d.owner_id=g.staff_id`}
  ${tx.readOnly ? sql`` : sql`FOR SHARE OF c,i,l,d`}`);
  if (rows.length !== 1) throw unavailable();

  if (kind === "approve") {
    const subject = await tx.query(sql`SELECT a.person_id AS author,s.person_id AS subject
    FROM operating_access.review_sources q
    JOIN public.finance_staff_bindings a ON a.staff_id=q.author_id
    JOIN public.finance_staff_bindings s ON s.staff_id=q.subject_id
    WHERE q.request_id=${input.requestID} AND q.team_id=${teamID} AND q.case_id=${caseID}
      AND q.client_id=${clientID} AND q.payer_ref=${payerRef}`);
    if (subject.rows.length !== 1) throw unavailable();
    const { author, subject: worker } = subject.rows[0];
    if (author === rows[0].person_id || worker === rows[0].person_id) throw forbidden();
  }
  let financeGrantID: number | null = null;
  // Reissuing a finance grant cannot silently revive an older operating grant.
  const pinned = rows[0].finance_grant_id;
  if (
    pinned !== null ||
    kind === "reconcile" ||
    (!isManager(actor) && kind !== "record-time") ||
    (kind === "export" && !isAdmin(actor))
  ) {
    if (!isFinance(actor) || pinned === null) throw forbidden();
    const grant = await requireBoundGrant(tx, actorID, {
      caseID,
      teamID,
      payee: { kind: "company" },
      capability: "reconcile",
    });
    financeGrantID = id(grant.result.objectID);
    if (financeGrantID !== pinned) throw forbidden();
  }
  return Object.freeze({ ...input, actorID, teamID, financeGrantID });
}

// Internal only. Restrict all rows to the returned tuple before counting,
// materialize the result in the transaction, and release it only after recheck.
export async function withOperatingScope<T>(
  ctx: Context,
  action: Action,
  run: (tx: Tx, scope: Scope) => Promise<T>,
): Promise<T> {
  const input = parse(action);
  const bound = Object.freeze({ ...ctx });
  const readOnly = readAction(input.kind);
  if (!readOnly && bound.readOnly) throw forbidden();
  return financeStorage(bound.p, readOnly, async (db) => {
    const actor = await recheckNativeStaff(bound.p, bound.user, db.req);
    const teamID = relationID(actor.team);
    if (typeof teamID !== "number") throw unavailable();
    const tx = Object.freeze({ ...db, actorID: Number(actor.id), teamID });
    const scope = await requireOperatingScope(tx, bound, input);
    const result = await run(tx, scope);
    const after = await requireOperatingScope(tx, bound, input);
    if (scope.financeGrantID !== after.financeGrantID) throw unavailable();
    return result;
  });
}
