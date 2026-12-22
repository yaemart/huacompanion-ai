import { useFunds } from "../CustomerFunds";
import { useEffect, useState } from "react";
import type { QuoteV3Public } from "../../../lib/quote-v3-types";
import type { AccessCaseView } from "../../../server/customer/business-projection";
import { quoteV3CustomerDraft, type QuoteV3CustomerTarget } from "./draft";

export type CustomerQuoteOffer = {
  customerID: number;
  serviceCase: Pick<
    AccessCaseView,
    "id" | "stage" | "latestQuote" | "capabilities" | "paymentPlan"
  >;
  sessionBinding?: string;
  track?: "legacy";
  control: { locked: boolean; submit: (target: QuoteV3CustomerTarget, consent: boolean) => void };
};
type Props = {
  quote: QuoteV3Public & { updatedAt: string };
  offer?: CustomerQuoteOffer;
  zh: boolean;
};

function Agreement({
  target,
  quote,
  deadline,
  zh,
  control,
}: {
  target: QuoteV3CustomerTarget;
  quote: Props["quote"];
  deadline: number;
  zh: boolean;
  control: CustomerQuoteOffer["control"];
}) {
  const [agree, setAgree] = useState(false);
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function check() {
      const remaining = deadline - Date.now();
      if (remaining <= 0) setExpired(true);
      else timer = setTimeout(check, Math.min(remaining, 2147483647));
    }
    check();
    return () => clearTimeout(timer);
  }, [deadline]);
  if (expired || Date.now() >= deadline) return <Unavailable zh={zh} expired />;
  return (
    <fieldset className="quote-check" data-joint={target.joint ? "" : undefined}>
      <legend>{zh ? "确认此版本报价" : "Confirm this quote version"}</legend>
      <strong>
        {zh ? "版本" : "Version"} {quote.revision} · {(quote.totalMinor / 100).toFixed(2)}{" "}
        {quote.currency}
      </strong>
      <label>
        <input type="checkbox" checked={agree} onChange={(e) => setAgree(e.target.checked)} />
        {target.joint
          ? zh
            ? "我同意此版报价及上述付款计划，包括收款方、各期金额、到期条件和退改规则。转用款项需另行同意。"
            : "I agree to this quote and payment plan, including payees, installments, due dates and refund rules. Transfers require separate consent."
          : zh
            ? "我已核对并同意此版本的费用、责任分工及条款。"
            : "I have reviewed and agree to the fees, responsibilities and terms of this version."}
      </label>
      <button
        type="button"
        disabled={!agree}
        onClick={() => {
          if (Date.now() >= deadline) setExpired(true);
          else if (agree && !control.locked) control.submit(target, true);
        }}
      >
        {target.joint
          ? zh
            ? "确认报价及付款计划"
            : "Confirm quote and payment plan"
          : zh
            ? "确认报价"
            : "Confirm quote"}
      </button>
    </fieldset>
  );
}
function Unavailable({ zh, expired }: { zh: boolean; expired?: boolean }) {
  return (
    <p className={expired ? "quote-expired" : undefined}>
      {expired && (zh ? "已过期，请重新核对。" : "Expired. Request an updated quote. ")}
      {zh
        ? "此版本当前仅供查看。如需确认，请联系工作人员。"
        : "Online confirmation is unavailable for this version. Please contact our team."}
    </p>
  );
}
export default function CustomerQuoteConfirm({ quote, offer, zh }: Props) {
  const deadline = Math.min(
    Date.parse(quote.expiresAt),
    ...quote.lines.map((line) => Date.parse(line.serviceWindow.startsAt) + 1),
  );
  const c = offer?.serviceCase;
  const funds = useFunds()?.view;
  const joint =
    c?.paymentPlan &&
    !offer?.track &&
    funds?.customerID === offer?.customerID &&
    funds?.caseID === c.id &&
    funds?.quoteID === quote.id &&
    funds.fingerprint === quote.contractFingerprint
      ? funds.joint
      : undefined;
  const sessionBinding = joint ? funds?.sessionBinding : offer?.sessionBinding;
  if (
    !offer ||
    !c ||
    offer.control.locked ||
    c.id !== quote.serviceCase ||
    c.stage !== "awaiting-confirmation" ||
    c.latestQuote !== quote.id ||
    c.capabilities.view !== true ||
    (c.paymentPlan ? !joint : c.capabilities.confirmQuote !== true) ||
    !sessionBinding
  )
    return <Unavailable zh={zh} expired={Date.now() >= deadline} />;
  const target = {
    customerID: offer.customerID,
    caseID: c.id,
    quoteID: quote.id,
    expectedQuoteUpdatedAt: quote.updatedAt,
    expectedQuoteFingerprint: quote.contractFingerprint,
    sessionBinding,
    ...(joint && { joint }),
    ...(offer.track && { track: offer.track }),
  };
  try {
    quoteV3CustomerDraft(target, "00000000-0000-4000-8000-000000000000");
  } catch {
    return <Unavailable zh={zh} />;
  }
  return (
    <Agreement
      key={JSON.stringify(target)}
      target={target}
      quote={quote}
      control={offer.control}
      zh={zh}
      deadline={deadline}
    />
  );
}
