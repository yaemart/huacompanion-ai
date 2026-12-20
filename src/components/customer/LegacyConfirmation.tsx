import { createContext, useContext, type ReactNode } from "react";
import { QuoteConfirm, useQuoteConfirmation } from "./QuoteConfirm";
type Row = Parameters<typeof QuoteConfirm>[0];
export const LegacyQuoteControl = createContext<
  ReturnType<typeof useQuoteConfirmation> | undefined
>(undefined);
export function LegacyConfirmation(
  props: Pick<Row, "customerID" | "locale"> & {
    onExpired: (status?: number) => void;
    reload: () => void;
    busy?: boolean;
    children: ReactNode;
  },
) {
  const { customerID, onExpired, reload, busy, locale, children } = props;
  const control = useQuoteConfirmation(customerID, onExpired, reload, "legacy", busy);
  return (
    <LegacyQuoteControl.Provider value={control}>
      {control.panel(locale)}
      {children}
    </LegacyQuoteControl.Provider>
  );
}
export function LegacyQuoteConfirm(
  props: Omit<Row, "control" | "serviceCase"> & {
    serviceCase: Omit<Row["serviceCase"], "capabilities"> & { confirmationBlocked?: boolean };
  },
) {
  const control = useContext(LegacyQuoteControl);
  return control && props.serviceCase.confirmationBlocked !== true ? (
    <QuoteConfirm
      {...props}
      serviceCase={{ ...props.serviceCase, capabilities: { view: true, confirmQuote: true } }}
      track="legacy"
      control={control}
    />
  ) : null;
}
