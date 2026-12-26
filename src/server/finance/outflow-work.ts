import { openAttempts } from "./outflow-day";
import { financePersonID } from "./identity";
import { serviceBasis, type Evidence } from "./service-evidence";
import { sql } from "@payloadcms/db-postgres";
import type { Payload } from "payload";
import { isDeepStrictEqual as same } from "node:util";
import { relationID } from "../../cms/access";
import { CrmError } from "../../lib/crm";
import { startable } from "./outflow-attempts";
import { checkRefundApproval } from "./refund-holds";
import { remittanceGaps } from "./remittance-returns";
import { project } from "./settlement-position";
import { digestOutflow } from "../../lib/finance/digest";
import { parseOutflow } from "../../lib/finance/outflow-protocol";
import { workActions, type WorkAction } from "../../lib/finance/work-actions";
import type { OutflowCommand } from "../../lib/finance/types";
import { uuid } from "../../lib/quote-v3-fields";
import { recheckNativeStaff, type CrmActor } from "../crm/access";
import type { DeliveryContext } from "../delivery/resource-transaction";
import { decisionSeal } from "../delivery/decision-transaction";
import { latest } from "../delivery/resources";
import { readBalances } from "./balances";
import { service, staffPayees, eligibleForGrant, requireBoundGrant } from "./grants";
import { sourcePayee, type OutflowScope } from "./outflow-access";
import { signedOutflows, type SignedOutflow } from "./outflow-history";
import { independentAction } from "./outflow-roles";
import { fail } from "./receipts";
import { refundRecord } from "./refund-plan";
import { refundBasis, refundSourceLimit } from "./refund-basis";
import { settlementPosition, validateSettlement, settlementChain } from "./settlements";
import { allowed } from "./staff-scope";
import { financeStorage } from "./storage";

type Input = Record<string, string>;
type Choice = { action: WorkAction; token: string; fields: string[] };
type Ticket = { operationKey: string; digest: string };
export type WorkRow = {
  title: string;
  status: string;
  currency: string;
  details: string[];
  metrics: Record<string, string>;
  actions: Choice[];
  lookup?: Ticket;
  checkFirst?: boolean;
};
type Build = (f: Input, key: string) => object | Promise<object>;
type Hold = Extract<OutflowCommand, { action: "start-outflow" }>["hold"];
const mask = (value: string) => "…" + value.slice(-6);
function validID(value: string) {
  try {
    return uuid(value);
  } catch {
    return fail(400);
  }
}
function units(value: string, max: bigint) {
  if (
    !/^(0|[1-9]\d{0,15})$/.test(value) ||
    BigInt(value) > max ||
    !Number.isSafeInteger(Number(value))
  )
    return fail(400);
  return Number(value);
}
async function access(ctx: DeliveryContext, user: CrmActor, caseID: number) {
  const actor = await recheckNativeStaff(ctx.p, user, ctx.req);
  const actorID = Number(actor.id);
  const team = relationID(actor.team) ?? fail(404);
  const scope = await service(ctx, caseID, team);
  const grants = new Map<WorkAction, number[]>();
  const { rows } =
    await ctx.query(sql`SELECT DISTINCT g.command->>'capability' AS cap FROM finance_grants g
JOIN finance_staff_bindings b ON b.id=g.binding_id WHERE g.case_id=${caseID} AND g.team_id=${team}
AND b.staff_id=${actorID} AND g.command->>'action'='grant-staff'`);
  for (const row of rows) {
    const cap = row.cap as WorkAction;
    if (
      !Object.hasOwn(workActions, cap) ||
      !eligibleForGrant(actor, cap) ||
      (cap === "request-refund-for-case" && actorID !== scope.owner)
    )
      continue;
    const ids = await allowed(() => staffPayees(ctx, actorID, team, caseID, cap));
    if (ids?.length) grants.set(cap, ids);
  }
  if (!grants.size) return fail(404);
  return { actorID, grants, scope };
}

async function proof(ctx: DeliveryContext, caseID: number, id: string, attempt?: string) {
  const ref = validID(id);
  const { rows } =
    await ctx.query(sql`SELECT source,content_digest,settlement FROM finance_payment_evidence
 WHERE reference=${ref} AND case_id=${caseID} AND customer_id IS NULL`);
  const row = rows[0] ?? fail(404);
  const facts = row.settlement as Record<string, unknown>;
  if (attempt && facts?.attemptKey !== attempt) return fail(404);
  return {
    facts,
    evidence: { reference: ref, source: row.source, contentDigest: row.content_digest },
  };
}

// Keep commands and private evidence server-side. A button identifies a specific
// reviewed snapshot, never an authorization or a replaceable object identifier.
export async function outflowWork(
  p: Payload,
  user: CrmActor,
  caseID: number,
  raw?: Record<string, unknown>,
  commit = false,
) {
  if (!Number.isSafeInteger(caseID) || caseID < 1 || caseID > 2147483647) return fail(400);
  return financeStorage(p, true, async (ctx) => {
    const rights = await access(ctx, user, caseID);
    const { actorID, grants, scope } = rights;
    const balances = await readBalances(ctx, caseID);
    if (balances.status !== "known") return fail(404);
    const state = balances;
    const { source } = state;
    const rows = await signedOutflows(ctx, caseID);
    const tasks: WorkRow[] = [];
    const draft = new Map<
      string,
      { choice: Choice; build: Build; revision: number; objectID: number | null }
    >();
    const card = (
      title: string,
      status: string,
      details: string[],
      metrics: Record<string, string>,
    ): WorkRow => ({
      title,
      status,
      currency: source.plan.currency,
      details,
      metrics,
      actions: [],
    });
    const blocked = new Set<WorkRow>();
    async function add(
      row: WorkRow,
      chain: SignedOutflow[],
      payee: number,
      action: WorkAction,
      fields: string[],
      snapshot: unknown,
      build: Build,
      check?: (scope: OutflowScope) => Promise<unknown>,
    ) {
      if (!grants.get(action)?.includes(payee)) return;
      if (
        !(await allowed(async () => {
          await independentAction(ctx, actorID, action, chain);
          return true;
        }))
      )
        return;
      if (check) {
        try {
          await check({
            caseID,
            teamID: scope.team,
            termsID: source.termsID,
            actorID,
            kind: "staff",
            action,
            payee: payee ? { kind: "provider", id: payee } : { kind: "company" },
          });
        } catch (error) {
          if (!(error instanceof CrmError) || ![403, 404, 409].includes(error.status)) throw error;
          row.status = "已暂停 · 请复核依据、授权及争议";
          blocked.add(row);
          return;
        }
      }
      const last = chain.at(-1);
      const revision = last?.receipt.revision ?? 0;
      const objectID = last?.objectID ?? null;
      const token = decisionSeal(ctx.p, "finance-work-v1", [
        caseID,
        actorID,
        scope.revision,
        source.digest,
        payee,
        objectID,
        revision,
        action,
        snapshot,
        row.metrics,
      ]);
      const choice = { action, token, fields };
      row.actions.push(choice);
      draft.set(token, { choice, build, revision, objectID });
    }
    const keep = (row: WorkRow) => {
      if (row.actions.length || row.lookup || blocked.has(row)) tasks.push(row);
    };
    async function execution(
      chain: SignedOutflow[],
      payee: number,
      hold: Hold,
      details: string[],
      deadline: string,
    ) {
      const steps = chain.filter(
        ({ cmd: c }) =>
          "hold" in c && c.hold.holdKey === hold.holdKey && c.hold.approvalID === hold.approvalID,
      );
      const first = steps[0]?.cmd;
      const prior = steps.at(-1);
      const last = prior?.cmd;
      const refund = hold.kind === "refund";
      const row = card(
        refund ? "分项退款" : "结算出款",
        "待执行",
        [...details, "去向 " + mask(hold.destinationRef), "执行截止 " + deadline],
        { 占额: String(hold.amountMinor) },
      );
      const offer = (action: WorkAction, fields: string[], build: Build) =>
        add(row, chain, payee, action, fields, hold, build);
      if (!last) {
        if (deadline > source.now)
          await add(
            row,
            chain,
            payee,
            "start-outflow",
            ["attemptKey"],
            hold,
            (f) => ({ hold, attemptKey: f.attemptKey }),
            async (current) => {
              const prior = chain.at(-1) ?? fail(503);
              const target = { caseID, objectID: prior.objectID, hold };
              if (hold.kind === "settlement")
                return settlementChain(ctx, current, { ...target, action: "start-outflow" });
              return startable(ctx, current, {
                ...target,
                expectedRevision: prior.receipt.revision,
                termsDigest: source.digest,
                effectiveFingerprint: source.plan.effectiveFingerprint,
              });
            },
          );
        else row.status = "已超期";
        await offer("cancel-outflow", ["reason"], (f) => ({ hold, reason: f.reason }));
      } else if (last.action === "record-outflow") {
        row.status = "待独立核实";
        row.details.push(
          last.channel + " · 流水 " + mask(last.reference) + " · " + last.occurredAt,
        );
        await offer("verify-outflow", [], () => ({ ...last, recordDigest: prior?.input }));
      } else if (
        first?.action === "start-outflow" &&
        (last.action === "start-outflow" || last.action === "mark-outflow-unknown")
      ) {
        const { attemptKey } = first;
        const current =
          openAttempts(rows, state, payee, hold.currency).find((a) => a.eventID === prior?.event) ??
          fail(503);
        const unknown = current.status === "unknown";
        row.checkFirst = unknown;
        for (const part of current.portions)
          if (part.paymentID) row.details.push("原付款 #" + part.paymentID);
        row.status = unknown ? "结果未知 · 禁止重付" : "执行中";
        if (first.expectedActorID === actorID && grants.get("start-outflow")?.includes(payee))
          row.lookup = { operationKey: first.operationKey, digest: steps[0].input };
        if (!unknown)
          await offer("mark-outflow-unknown", ["reason"], (f) => ({
            hold,
            attemptKey,
            reason: f.reason,
          }));
        await offer("record-outflow", ["reference"], async (f) => {
          const { facts, evidence } = await proof(ctx, caseID, f.reference, attemptKey);
          const { channel, merchantAccountID, reference, occurredAt } = facts;
          return {
            hold,
            attemptKey,
            evidence,
            channel,
            merchantAccountID,
            reference,
            occurredAt,
            amountMinor: hold.amountMinor,
            currency: hold.currency,
          };
        });
        await offer("fail-outflow", ["reference", "reason"], async (f) => ({
          hold,
          attemptKey,
          reason: f.reason,
          evidence: (await proof(ctx, caseID, f.reference, attemptKey)).evidence,
        }));
      }
      keep(row);
    }
    const groups = new Map<number, SignedOutflow[]>();
    for (const row of rows) {
      if (row.facts.header.terms_id !== source.termsID) continue;
      const group = groups.get(row.objectID) ?? [];
      group.push(row);
      groups.set(row.objectID, group);
    }
    const segments = new Map<string, Evidence>();
    const used = new Set<string>();
    for (const { cmd } of rows) {
      if (cmd.action === "record-service-evidence") segments.set(cmd.segmentKey, cmd);
      if (cmd.action === "propose-payable" && cmd.basis.kind === "service")
        used.add(cmd.basis.segmentKey);
    }
    async function segmentDetails(evidence: Evidence) {
      const s = evidence.proof;
      const eligible = await allowed(async () => {
        await requireBoundGrant(
          ctx,
          evidence.expectedActorID,
          {
            caseID,
            teamID: scope.team,
            payee: { kind: "company" },
            capability: "record-service-evidence",
          },
          actorID,
        );
        return (await financePersonID(ctx, s.reviewerID)) !== (await financePersonID(ctx, actorID));
      });
      if (!eligible) return;
      return [
        "服务商 #" +
          s.providerID +
          " · 分段 [" +
          s.from +
          ", " +
          s.to +
          ") " +
          (s.unit === "hour" ? "分钟" : "次"),
        "验收 " +
          mask(s.acceptanceRef) +
          " · 供价 v" +
          s.priceVersion +
          " · 合同 v" +
          s.contractVersion,
      ];
    }
    if (grants.get("propose-payable")?.includes(0)) {
      for (const [key, evidence] of segments) {
        if (used.has(key)) continue;
        const details = await segmentDetails(evidence);
        if (!details) continue;
        const items = await ctx.query(
          sql`SELECT id FROM delivery_items WHERE service_case_id=${caseID} AND line_id=${evidence.itemKey}`,
        );
        if (!items.rows.length) continue;
        const live = await allowed(() => serviceBasis(ctx, Number(items.rows[0].id), key));
        if (!live) continue;
        if (live.status !== "verified") {
          tasks.push(card("供应服务", "待补齐验收或处理争议", details, {}));
          continue;
        }
        const { fields } = live;
        const row = card(
          "供应服务",
          "分段已验收",
          [...details, "受益方 " + mask(fields.beneficiaryRef) + " · 到期 " + fields.dueAt],
          { 拟付: String(fields.amountMinor) },
        );
        await add(row, [], 0, "propose-payable", [], fields.basisDigest, () => fields);
        keep(row);
      }
    }
    async function refundReview(chain: SignedOutflow[]) {
      const last = chain.at(-1) ?? fail(503);
      const c = last.cmd;
      if (
        c.action === "agree-refund" ||
        c.action === "propose-refund" ||
        c.action === "request-refund" ||
        c.action === "request-refund-for-case"
      ) {
        const target = await allowed(() => sourcePayee(ctx, state, c, chain, true));
        if (!target) return;
        const id = target.kind === "company" ? 0 : target.id;
        const plan = refundRecord(last);
        const { aftercareKey, aftercareRevision, basisDigest, refundTermsVersion, entries } = c;
        const { expiresAt, planVersion, planDigest } = plan;
        const fields = {
          aftercareKey,
          aftercareRevision,
          basisDigest,
          refundTermsVersion,
          entries,
          expiresAt,
          planVersion,
          planDigest,
        };
        const agreed = c.action === "agree-refund";
        const row = card(
          "退款 #" + last.objectID,
          agreed ? "客户已同意" : expiresAt ? "待客户同意" : "待签署核定依据",
          [
            (id ? "服务商 #" + id : "华伴") +
              " · 退款条款 v" +
              refundTermsVersion +
              " · 方案 v" +
              planVersion,
            ...plan.basis.sources.map(({ entry: e, origin }) => {
              const line = plan.basis.lines.findIndex((l) => l.origin === origin);
              if (line < 0) return fail(503);
              return (
                "权益行 " +
                (line + 1) +
                " · 原款 " +
                mask(e.paymentKey) +
                " → " +
                mask(e.destinationRef) +
                " · " +
                e.amountMinor +
                " 最小单位"
              );
            }),
            ...plan.lines.map(
              (l, i) =>
                "权益行 " +
                (i + 1) +
                " · " +
                l.publicNote +
                " · 已完成 " +
                l.done +
                " · 剩余 " +
                l.remaining +
                "（" +
                l.unit +
                "）" +
                " · 可退费用 " +
                (l.refundableFeeMinor ?? "待核定") +
                " · 保留 " +
                (l.retainedMinor ?? "待核定") +
                " · 不退费用 " +
                (l.nonRefundableFeeMinor ?? "待核定") +
                "（最小单位）",
            ),
            ...(expiresAt ? ["有效期至 " + expiresAt] : []),
          ],
          {
            申请: String(entries.reduce((n, e) => n + e.amountMinor, 0)),
            ...Object.fromEntries(
              plan.lines.flatMap((l, i) =>
                l.limitMinor === null
                  ? []
                  : [
                      ["权益行 " + (i + 1) + " 可退上限", String(l.limitMinor)],
                      ["权益行 " + (i + 1) + " 占额", l.heldMinor],
                      ["权益行 " + (i + 1) + " 已退", l.refundedMinor],
                    ],
              ),
            ),
          },
        );
        if (!expiresAt && grants.get("propose-refund")?.includes(id)) {
          const gaps = await remittanceGaps(ctx, caseID, last.objectID);
          if (gaps.length) {
            row.status = "代收待返还";
            row.metrics.待返还 = String(gaps.reduce((n, g) => n + g.amountMinor, 0n));
          }
        }
        if (expiresAt && expiresAt > source.now) {
          if (agreed)
            await add(
              row,
              chain,
              id,
              "approve-refund",
              [],
              last.input,
              () => ({
                ...fields,
                consentDigest: last.input,
              }),
              (current) =>
                checkRefundApproval(ctx, current, {
                  ...fields,
                  planDigest: planDigest ?? fail(503),
                  expiresAt,
                  consentDigest: last.input,
                  caseID,
                  objectID: last.objectID,
                  expectedRevision: last.receipt.revision,
                  termsVersion: source.version,
                  termsDigest: source.digest,
                  effectiveFingerprint: source.plan.effectiveFingerprint,
                  expectedCaseRevision: scope.revision,
                }),
            );
          await add(row, chain, id, "reject-refund", ["reason"], last.input, (f) => ({
            ...fields,
            reason: f.reason,
          }));
        }
        if (
          !expiresAt &&
          grants.get("propose-refund")?.includes(id) &&
          (await allowed(async () => {
            await independentAction(ctx, actorID, "propose-refund", chain);
            return true;
          }))
        )
          tasks.push(row);
        else keep(row);
      }
    }
    async function reservations(chain: SignedOutflow[]) {
      const last = chain.at(-1) ?? fail(503);
      for (const approved of chain) {
        const cmd = approved.cmd;
        if (cmd.action === "approve-refund") {
          // Historical read-model entries have no actionable plan. Their holds
          // and verified amounts still count in readBalances.
          if (!approved.refundRecord) continue;
          const plan = refundRecord(approved);
          for (const [index, e] of cmd.entries.entries()) {
            const hold: Hold = {
              kind: "refund",
              approvalID: approved.event,
              holdKey: plan.holdKeys?.[index] ?? fail(503),
              holdRevision: 1,
              allocationKey: e.allocationKey,
              allocationRevision: e.allocationRevision,
              paymentKey: e.paymentKey,
              destinationRef: e.destinationRef,
              currency: e.currency,
              amountMinor: e.amountMinor,
            };
            const target = await allowed(() =>
              sourcePayee(ctx, state, { ...cmd, entries: [e] }, chain, true),
            );
            if (target)
              await execution(
                chain,
                target.kind === "company" ? 0 : target.id,
                hold,
                [
                  "退款 #" +
                    approved.objectID +
                    " · 分项 " +
                    (index + 1) +
                    " · 原款 " +
                    mask(e.paymentKey),
                ],
                cmd.expiresAt,
              );
          }
        }
        if (
          cmd.action === "approve-settlement" ||
          (cmd.action === "propose-settlement" && approved === last)
        ) {
          const { beneficiaryRef, destinationRef, entries, expiresAt } = cmd;
          const amountMinor = entries.reduce((n, e) => n + e.amountMinor, 0);
          const details = [
            "受益方 " + mask(beneficiaryRef),
            ...entries.map(
              (e) =>
                "应付 #" +
                e.payableID +
                " · v" +
                e.payableRevision +
                " · " +
                e.amountMinor +
                " 最小单位",
            ),
          ];
          if (cmd.action === "approve-settlement") {
            await execution(
              chain,
              0,
              {
                kind: "settlement",
                approvalID: approved.event,
                holdKey: cmd.operationKey,
                holdRevision: 1,
                beneficiaryRef,
                destinationRef,
                entries,
                currency: entries[0].currency,
                amountMinor,
              },
              details,
              expiresAt,
            );
          } else if (expiresAt > source.now) {
            const row = card(
              "结算 #" + last.objectID,
              "待审批",
              [...details, "去向 " + mask(destinationRef), "有效期至 " + expiresAt],
              { 申请: String(amountMinor) },
            );
            await add(
              row,
              chain,
              0,
              "approve-settlement",
              [],
              last.input,
              () => ({
                ...cmd,
                proposalDigest: last.input,
              }),
              async (current) => {
                await requireBoundGrant(
                  ctx,
                  cmd.expectedActorID,
                  { ...current, capability: "propose-settlement" },
                  actorID,
                );
                return validateSettlement(ctx, rows, cmd, last.event);
              },
            );
            keep(row);
          }
        }
      }
    }
    async function payableTasks(chain: SignedOutflow[]) {
      const proposal = chain[0];
      const original = proposal.cmd;
      if (original.action !== "propose-payable") return;
      const { payable, commission, remittance } = proposal.facts;
      const payableID = Number((payable ?? commission ?? remittance)?.payable_id);
      if (
        !payableID ||
        !["approve-payable", "propose-settlement", "resolve-dispute", "dispute-payable"].some((a) =>
          grants.get(a as WorkAction)?.includes(0),
        )
      )
        return;
      const pos = await settlementPosition(ctx, caseID, payableID);
      const { net, disputes } = project(rows, payableID, source.now);
      const { available, held, settled, disputed, recovery, payableRevision, allocationRevision } =
        pos;
      const { beneficiaryRef, basis, dueAt, currency, amountMinor } = original;
      const title = { service: "服务费", commission: "佣金", remittance: "代收转付" }[basis.kind];
      const row = card(
        title + " · 应付 #" + payableID,
        pos.status === "draft"
          ? "待审批"
          : disputes.size
            ? "部分争议"
            : available
              ? "可申请结算"
              : "暂无可结款",
        [
          "受益方 " + mask(beneficiaryRef) + " · 合同 v" + original.contractVersion,
          "到期 " + dueAt,
          ...Array.from(
            disputes.values(),
            (d) => "争议区间 [" + d.from + ", " + d.to + ") 最小单位",
          ),
        ],
        {
          原始应付: String(amountMinor),
          净应付: String(net),
          可结: String(available),
          占额: String(held),
          实付: String(settled),
          争议冻结: String(disputed),
          追偿: String(recovery),
        },
      );
      if (pos.status === "draft") {
        if (basis.kind === "service") {
          const evidence = segments.get(basis.segmentKey) ?? fail(503);
          const details = await segmentDetails(evidence);
          if (!details) return;
          row.details.push(...details);
        }
        await add(row, chain, 0, "approve-payable", [], proposal.input, () => ({
          ...original,
          proposalDigest: proposal.input,
        }));
      } else {
        if (available > 0n)
          await add(
            row,
            [],
            0,
            "propose-settlement",
            ["amount", "destination", "expiresAt"],
            [payableID, payableRevision, allocationRevision],
            (f) => ({
              beneficiaryRef,
              destinationRef: f.destination,
              expiresAt: f.expiresAt,
              entries: [
                {
                  payableID,
                  payableRevision,
                  allocationRevision,
                  currency,
                  amountMinor: units(f.amount, available),
                },
              ],
            }),
          );
        await add(
          row,
          chain,
          0,
          "dispute-payable",
          ["from", "to", "reason"],
          proposal.input,
          (f) => ({
            ...original,
            fromMinor: units(f.from, BigInt(amountMinor)),
            toMinor: units(f.to, BigInt(amountMinor)),
            reason: f.reason,
          }),
        );
        for (const d of chain) {
          if (
            d.cmd.action !== "dispute-payable" ||
            chain.some((r) => r.cmd.action === "resolve-dispute" && r.cmd.disputeID === d.event)
          )
            continue;
          const task = card(
            title + " · 争议 #" + d.event,
            "待复核",
            ["应付 #" + payableID + " · 区间 [" + d.cmd.fromMinor + ", " + d.cmd.toMinor + ")"],
            { 争议: String(d.cmd.toMinor - d.cmd.fromMinor) },
          );
          await add(
            task,
            chain,
            0,
            "resolve-dispute",
            ["reference", "reason"],
            d.input,
            async (f) => ({
              disputeID: d.event,
              disputeRevision: d.receipt.revision,
              reason: f.reason,
              evidence: (await proof(ctx, caseID, f.reference)).evidence,
            }),
          );
          keep(task);
        }
      }
      if (
        row.actions.length ||
        (pos.status !== "draft" && grants.get("propose-settlement")?.includes(0))
      )
        tasks.push(row);
    }
    for (const chain of groups.values()) {
      await refundReview(chain);
      await reservations(chain);
      await payableTasks(chain);
    }
    for (const payment of state.payments) {
      const payee = payment.payee.kind === "company" ? 0 : payment.payee.id;
      if (
        !grants.get("request-refund-for-case")?.includes(payee) ||
        payment.pending ||
        payment.reconciliationHold
      )
        continue;
      const result =
        await ctx.query(sql`SELECT payment_key FROM finance_payer_proofs WHERE root_id=${payment.rootID}
AND payment_id=${payment.id} AND evidence_event=${payment.evidenceEventID} AND payer_ref=${payment.payerRef}`);
      const paymentKey = result.rows[0]?.payment_key;
      if (!paymentKey) continue;
      const balanceRevision = payment.revision;
      async function intake(
        label: string,
        limit: bigint,
        H: bigint,
        R: bigint,
        terms: number,
        part: object,
      ) {
        const row = card(
          "原款 #" + payment.id + " · " + label,
          "待核定",
          ["申请上限包含待返还的代收款。最终可退金额以核定方案为准。"],
          { 可申请: String(limit), 占额: String(H), 已退: String(R) },
        );
        if (limit > 0n)
          await add(
            row,
            [],
            payee,
            "request-refund-for-case",
            ["amount", "destination", "reason"],
            [paymentKey, balanceRevision, part],
            (f, key) => ({
              aftercareKey: key,
              aftercareRevision: 1,
              basisDigest: source.digest,
              refundTermsVersion: terms,
              reason: f.reason,
              entries: [
                {
                  paymentKey,
                  balanceRevision,
                  allocationKey: key,
                  allocationRevision: balanceRevision,
                  destinationRef: f.destination,
                  currency: payment.currency,
                  amountMinor: units(f.amount, limit),
                  ...part,
                },
              ],
            }),
          );
        tasks.push(row);
      }
      const excess = [...payment.surplus.values()];
      if (payment.unallocated > 0n || excess.length)
        await intake(
          "多付款",
          payment.unallocated,
          excess.reduce((sum, d) => sum + d.H, 0n),
          excess.reduce((sum, d) => sum + d.R, 0n),
          source.version,
          {
            kind: "overpayment",
          },
        );
      for (const [allocationKey, d] of payment.details) {
        const i = state.installments.find((t) => t.installmentID === d.installmentID);
        if (!i) continue;
        const { lineId, sourceVersion, lineRevision, installmentID, installmentRevision } = i;
        const line = source.versions.flatMap((v) => v.plan.lines).find((l) => l.lineId === lineId);
        if (!line) continue;
        const item = source.items.get(lineId) ?? source.closed.get(installmentID)?.itemID;
        const itemRevision = item ? ((await latest(ctx, item))?.revision ?? 1) : null;
        const limit = refundSourceLimit(state, payment, allocationKey, true);
        await intake(
          (i.purpose === "collection" ? "代收" : "服务") + " " + mask(installmentID),
          limit,
          d.outflow.H,
          d.outflow.R,
          line.refundTermsVersion,
          {
            kind: "installment",
            allocationKey,
            allocationRevision: d.revision,
            lineId,
            sourceVersion,
            lineRevision,
            installmentID,
            installmentRevision,
            itemKey: item ? lineId : null,
            itemRevision,
          },
        );
      }
    }
    if (!same(rights, await access(ctx, user, caseID))) return fail(403);
    if (!raw) return { actorID, caseID, rows: tasks };
    const { fields, operationKey, token, digest } = raw;
    if (
      raw.actorID !== actorID ||
      typeof token !== "string" ||
      typeof operationKey !== "string" ||
      !fields ||
      typeof fields !== "object" ||
      Array.isArray(fields) ||
      !same(
        Object.keys(raw).sort(),
        [
          "action",
          "protocol",
          "actorID",
          "caseID",
          "token",
          "operationKey",
          "fields",
          ...(commit ? ["digest"] : []),
        ].sort(),
      )
    )
      return fail(400);
    const { choice, build, revision, objectID } = draft.get(token) ?? fail(409);
    if (
      raw.action !== choice.action ||
      !same(Object.keys(fields).sort(), [...choice.fields].sort()) ||
      Object.values(fields).some((v) => typeof v !== "string")
    )
      return fail(400);
    const data = await build(fields as Input, validID(operationKey));
    let cmd: OutflowCommand;
    try {
      cmd = parseOutflow({
        ...data,
        protocol: "finance-outflow-v1",
        operationKey,
        action: choice.action,
        expectedActorID: actorID,
        caseID,
        expectedCaseRevision: scope.revision,
        objectID,
        expectedRevision: revision,
        termsVersion: source.version,
        termsDigest: source.digest,
        effectiveFingerprint: source.plan.effectiveFingerprint,
      });
    } catch {
      return fail(400);
    }
    if (cmd.action === "request-refund-for-case")
      cmd.basisDigest = (await refundBasis(ctx, cmd)).digest;
    const hash = digestOutflow(cmd);
    if (!commit) return { digest: hash };
    if (hash !== digest) return fail(409);
    return cmd;
  });
}
