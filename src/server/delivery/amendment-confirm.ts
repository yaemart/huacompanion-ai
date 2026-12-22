import { authorizeTransfer, existingMovement } from "../finance/transfer";
import { prepareAmendment } from "../finance/amendment";
import { signAmendment } from "../finance/sign";
import { sql } from "@payloadcms/db-postgres";
import type { Payload, PayloadRequest } from "payload";
import { isDeepStrictEqual } from "node:util";
import { CrmError } from "../../lib/crm";
import { validateQuoteV3Stored } from "../../lib/quote-v3-contract";
import type { CrmActor } from "../crm/access";
import { currentQuoteV3Customer, type QuoteV3CustomerPrincipal } from "../customer/quote-v3-auth";
import { accessTrack, hasBusinessCapability } from "../customer/access-read";
import {
  requireConfirmationTime,
  verifyAmendmentReferences,
} from "../customer/quote-v3-references";
import { quoteConfirmationSession } from "../../lib/customer";
import { authorizeDeliveryCustomer, offers } from "./decisions";
import { currentDecisionGrant } from "./decision-grants";
import { decisionSeal, decisionWrite } from "./decision-transaction";
import { readDeliveryTransaction } from "./transaction";
import { resourceFail as fail, id, parse } from "./resource-contract";
import { sendInput, withdrawInput, customerInput } from "./amendment-contract";
import { amendmentContext } from "./amendment-store";
import { actionReceipt, appendAction, lifecycle } from "./amendment-actions";
import { assembleAmendment } from "./amendment-material";
import { dbTime } from "./capacity";
import { deliveryClosed } from "./case-progress";
import { activeDeliveryStage, latest, publicSchedule } from "./resources";
import { effectiveContract } from "./effective-contract";
import { deliveryEvidence } from "./pending-evidence";
import { workHistory } from "./execution";
import { nativeDecisions } from "./decision-evidence";

function staffAction(
  p: Payload,
  user: CrmActor,
  cmd: ReturnType<typeof sendInput | typeof withdrawInput>,
) {
  const authorize = async (req: PayloadRequest, readOnly: boolean) => {
    const ctx = await amendmentContext(p, user, req, cmd.caseID, readOnly);
    if (ctx.actor.id !== cmd.expectedActorID) return fail(403);
    return ctx;
  };
  return decisionWrite(
    p,
    authorize,
    (ctx) => actionReceipt(ctx, cmd),
    async (ctx) => {
      const stored = await lifecycle(ctx, cmd.caseID, cmd.amendmentID);
      const { draft, material, status } = stored;
      const c = await p.findByID({
        collection: "service-cases",
        id: cmd.caseID,
        depth: 0,
        req: ctx.req,
      });
      if (
        cmd.expectedCaseRevision !== c.revision ||
        cmd.expectedRevision !== stored.revision ||
        cmd.quoteID !== draft.quoteID ||
        cmd.quoteRevision !== draft.quoteRevision ||
        cmd.contractFingerprint !== draft.contractFingerprint ||
        cmd.fingerprint !== material.fingerprint ||
        cmd.previousFingerprint !== draft.previousFingerprint
      )
        return fail();
      if (cmd.action === "send") {
        if (status !== "approved") return fail();
        const fresh = await assembleAmendment(
          ctx,
          user,
          draft,
          cmd.amendmentID,
          material.bundle?.quote ?? null,
        );
        if (!isDeepStrictEqual(fresh, material)) return fail();
        await prepareAmendment(
          ctx,
          cmd.caseID,
          cmd.amendmentID,
          material.fingerprint,
          material.finance,
        );
      } else if (status !== "approved" && status !== "sent") return fail();
      const at = await dbTime(ctx);
      if (cmd.action === "send") checkTime(stored, at);
      await appendAction(ctx, cmd, stored, at);
    },
  );
}
export async function sendAmendment(p: Payload, user: CrmActor, raw: unknown) {
  return staffAction(p, user, parse(sendInput, raw));
}
export async function withdrawAmendment(p: Payload, user: CrmActor, raw: unknown) {
  return staffAction(p, user, parse(withdrawInput, raw));
}

async function customerContext(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  req: PayloadRequest,
  caseID: number,
  readOnly: boolean,
) {
  const ctx = await authorizeDeliveryCustomer(p, principal, req, caseID, readOnly);
  const row = (
    await ctx.query(sql`SELECT c.revision,i.team_id FROM service_cases c JOIN inquiries i ON c.inquiry_id=i.id
 WHERE c.id=${caseID} ${readOnly ? sql`` : sql`FOR UPDATE OF c,i`}`)
  ).rows[0];
  if (!row?.team_id) return fail(404);
  const track = await accessTrack(p, ctx.customer.id, req);
  const canConfirm =
    track === "legacy" ||
    (await hasBusinessCapability(
      p,
      ctx.customer.id,
      { kind: "service-case", id: caseID },
      "confirm-quote",
      req,
    ));
  return { ...ctx, track, canConfirm, teamID: id(row.team_id), revision: id(Number(row.revision)) };
}
type CustomerContext = Awaited<ReturnType<typeof customerContext>>;
type Stored = Awaited<ReturnType<typeof lifecycle>>;
async function offer(ctx: CustomerContext, stored: Stored) {
  const { customer, caseID, p } = ctx;
  const { proposal: v, fingerprint } = stored.material;
  const dispositions = v.lines.flatMap((m) =>
    "done" in m
      ? [{ itemID: m.itemID, acceptCompleted: m.done, cancelRemaining: m.remaining }]
      : [],
  );
  const grantID = dispositions.length
    ? await currentDecisionGrant(ctx, { caseID, customerID: customer.id })
    : null;
  const finance = stored.material.finance;
  const envelope = finance
    ? (
        await ctx.query(
          sql`SELECT envelope FROM finance_amendment_approvals WHERE amendment_id=${v.amendmentID} AND case_id=${caseID}`,
        )
      ).rows[0]?.envelope
    : null;
  if (finance && typeof envelope !== "string") return fail(503);
  const target = {
    ...(finance ? { envelopeDigest: String(envelope) } : {}),
    protocol: "delivery-amendment-confirm-v1",
    caseID,
    amendmentID: v.amendmentID,
    expectedRevision: stored.revision,
    expectedCustomerID: customer.id,
    expectedCaseRevision: ctx.revision,
    fingerprint,
    previousFingerprint: v.previousFingerprint,
    dispositions,
  };
  const proposalDigest = decisionSeal(p, "amendment-offer-v1", [
    target,
    ctx.track,
    customer.customerSessionID,
    grantID,
    stored.prior,
  ]);
  const { title, scope, included, excluded, terms, currency } = v.terms;
  return {
    grantID,
    view: {
      ...v,
      ...(finance
        ? {
            paymentPlan: finance.plan.lines.map(
              ({
                lineId,
                currency,
                amountMinor,
                prepayment,
                publicNote,
                installments,
                purpose,
                refundTermsVersion,
                direction,
              }) => ({
                purpose,
                refundTermsVersion,
                direction,
                lineId,
                currency,
                amountMinor,
                prepayment,
                publicNote,
                installments,
              }),
            ),
          }
        : {}),
      terms: { title, scope, included, excluded, terms, currency },
      status: stored.status,
      canConfirm:
        ctx.canConfirm &&
        (!finance || ctx.track === "v1") &&
        (!dispositions.length || !!grantID) &&
        stored.status === "sent" &&
        ctx.revision === stored.draft.expectedCaseRevision &&
        v.expiresAt > (await dbTime(ctx)),
      target: { ...target, proposalDigest },
    },
  };
}
function requirePublished(stored: Stored) {
  if (stored.status !== "sent" && stored.revision !== 5) return fail(404);
}

function checkTime(stored: Stored, at: string) {
  if (at >= stored.material.proposal.expiresAt) return fail();
  if (stored.material.bundle) requireConfirmationTime(stored.material.bundle.quote, at);
}

export async function readCustomerAmendment(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  caseID: number,
  amendmentID: number,
) {
  return readDeliveryTransaction(p, async (req) => {
    const ctx = await customerContext(p, principal, req, id(caseID), true);
    return publishedAmendment(ctx, id(amendmentID));
  });
}

async function publishedAmendment(ctx: CustomerContext, amendmentID: number) {
  const stored = await lifecycle(ctx, ctx.caseID, amendmentID);
  requirePublished(stored);
  const { view } = await offer(ctx, stored);
  if (view.canConfirm) {
    try {
      await verifyCurrent(ctx, stored);
      checkTime(stored, await dbTime(ctx));
    } catch (error) {
      if (!(error instanceof CrmError) || error.status !== 409) throw error;
      view.canConfirm = false;
    }
  }
  return view;
}

// Share a single authorized snapshot across the live contract, decisions and published history.
export function customerDeliveryWorkspace(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  caseID: number,
) {
  return readDeliveryTransaction(p, async (req) => {
    const ctx = await customerContext(p, principal, req, id(caseID), true);
    const { view, contract, stage } = await offers(ctx);
    const { title, scope, included, excluded, terms, currency } = contract.terms;
    const rows = await ctx.query(
      sql`SELECT amendment_id FROM delivery_amendment_actions WHERE service_case_id=${caseID} AND status='sent' ORDER BY id DESC`,
    );
    const amendments = [];
    for (const row of rows.rows) {
      const a = await publishedAmendment(ctx, id(row.amendment_id));
      amendments.push({
        ...a,
        canDecline: ctx.canConfirm && (!a.paymentPlan || ctx.track === "v1") && a.status === "sent",
      });
    }
    const items = [];
    for (const item of view.items) {
      const itemID = item.target.itemID;
      const line = contract.lines.get(itemID);
      if (!line) return fail(503);
      items.push({
        ...item,
        line,
        archived: contract.archived.has(itemID),
        schedule: publicSchedule(await latest(ctx, itemID), item.status),
      });
    }
    return {
      ...view,
      stage,
      canConfirm: ctx.canConfirm,
      customerID: ctx.customer.id,
      sessionBinding: quoteConfirmationSession(p.secret, {
        id: ctx.customer.id,
        customerSessionID: id(ctx.customer.customerSessionID),
      }),
      items,
      amendments,
      agreement: {
        title,
        scope,
        included,
        excluded,
        terms,
        currency,
        totalMinor: contract.totalMinor,
        retained: contract.retained,
      },
    };
  });
}

async function verifyCurrent(ctx: CustomerContext, stored: Stored) {
  const { caseID, p, req } = ctx;
  const c = await p.findByID({ collection: "service-cases", id: caseID, req, depth: 0 });
  if (
    c.revision !== stored.draft.expectedCaseRevision ||
    !activeDeliveryStage(c.stage) ||
    (await deliveryClosed(ctx, caseID))
  )
    return fail();
  const origin = (await deliveryEvidence(p, req, [c])).sources.get(caseID);
  if (
    !origin?.existing ||
    origin.existing.batchID !== stored.material.batchID ||
    origin.quote.reviewStatus !== "approved"
  )
    return fail(503);
  const base = validateQuoteV3Stored(origin.quote);
  const state = await effectiveContract(ctx, base);
  const { proposal, bundle } = stored.material;
  if (base.id !== proposal.quoteID || state.fingerprint !== proposal.previousFingerprint)
    return fail();
  const decisions = await nativeDecisions(ctx, caseID);
  for (const m of proposal.lines) {
    if (!("done" in m)) continue;
    const h = await latest(ctx, m.itemID);
    const work = await workHistory(ctx, m.itemID, m.original);
    if (
      !state.paused.has(m.itemID) ||
      (h?.revision ?? 1) !== m.itemRevision ||
      (decisions.get(m.itemID)?.sequence ?? 0) !== m.decisionRevision ||
      work.done !== m.done ||
      work.remaining !== m.remaining
    )
      return fail();
  }
  if (bundle) await verifyAmendmentReferences(p, req, bundle, ctx.teamID);
}
export async function confirmAmendment(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  raw: unknown,
) {
  const cmd = parse(customerInput, raw);
  const authorize = async (req: PayloadRequest, readOnly: boolean) => {
    const ctx = await customerContext(p, principal, req, cmd.caseID, readOnly);
    if (ctx.customer.id !== cmd.expectedCustomerID || !ctx.canConfirm) return fail(403);
    return ctx;
  };
  return decisionWrite(
    p,
    authorize,
    async (ctx) => {
      const receipt = await actionReceipt(ctx, cmd);
      const consent = cmd.transferConsent;
      if (consent) {
        const signed = await existingMovement(
          ctx,
          { kind: "customer", customer: principal },
          consent.operationKey,
          consent,
        );
        if (receipt && !signed) return fail(503);
        if (!receipt && signed) return fail();
      }
      return receipt;
    },
    async (ctx) => {
      const stored = await lifecycle(ctx, cmd.caseID, cmd.amendmentID);
      requirePublished(stored);
      if (stored.status !== "sent") return fail();
      // A historical inquiry link does not grant a veto over a funded change.
      if (stored.material.finance && ctx.track !== "v1") return fail(403);
      const { grantID, view } = await offer(ctx, stored);
      const accepting = cmd.action === "confirm";
      if (accepting && view.target.dispositions.length && !grantID) return fail(403);
      if (
        Object.entries(view.target).some(
          ([key, value]) => !isDeepStrictEqual(Reflect.get(cmd, key), value),
        )
      )
        return fail();
      if (accepting) await verifyCurrent(ctx, stored);
      if ("envelopeDigest" in cmd !== !!stored.material.finance) return fail();
      const approval = accepting
        ? await prepareAmendment(
            ctx,
            cmd.caseID,
            cmd.amendmentID,
            cmd.fingerprint,
            stored.material.finance,
            principal,
            "envelopeDigest" in cmd ? cmd.envelopeDigest : undefined,
          )
        : undefined;
      const customer = await currentQuoteV3Customer(p, principal, ctx.req);
      // Grant validity and the signed fact must be evaluated at exactly the same instant.
      const at = await dbTime(ctx);
      if (
        accepting &&
        grantID &&
        (await currentDecisionGrant(ctx, { caseID: cmd.caseID, customerID: customer.id }, at)) !==
          grantID
      )
        return fail(403);
      if (accepting) checkTime(stored, at);
      const actionID = await appendAction(
        ctx,
        cmd,
        stored,
        at,
        id(customer.customerSessionID),
        accepting ? grantID : null,
      );
      if (approval) await signAmendment(ctx, principal, actionID, approval);
      if (cmd.transferConsent) await authorizeTransfer({ ...ctx, principal }, cmd.transferConsent);
    },
  );
}

export function verifyWorkspaceAccess(
  p: Payload,
  principal: QuoteV3CustomerPrincipal,
  caseID: number,
) {
  return readDeliveryTransaction(p, async (req) => {
    const ctx = await customerContext(p, principal, req, id(caseID), true);
    const customerID = ctx.customer.id;
    return {
      customerID,
      canConfirm: ctx.canConfirm,
      authorized: !!(await currentDecisionGrant(ctx, { customerID, caseID })),
    };
  });
}
