import { createContext, useContext, type ReactNode } from "react";
import type { Locale } from "../../lib/locales";
import { QuoteConfirm, useQuoteConfirmation } from "./QuoteConfirm";
type Row = Parameters<typeof QuoteConfirm>[0];
const Confirmation = createContext<Row["control"] | undefined>(undefined);
export function LegacyConfirmation({
  customerID,
  locale,
  onExpired,
  reload,
  busy,
  children,
}: {
  customerID: number;
  locale: Locale;
  onExpired: (status?: number) => void;
  reload: () => void;
  busy?: boolean;
  children: ReactNode;
}) {
  const control = useQuoteConfirmation(customerID, onExpired, reload, "legacy");
  return (
    <Confirmation.Provider value={{ ...control, locked: control.locked || !!busy }}>
      {control.panel(locale)}
      {children}
    </Confirmation.Provider>
  );
}
export function LegacyQuoteConfirm({
  customerID,
  serviceCase,
  quote,
  locale,
}: Omit<Row, "control" | "serviceCase"> & {
  serviceCase: Omit<Row["serviceCase"], "capabilities">;
}) {
  const control = useContext(Confirmation);
  return control ? (
    <QuoteConfirm
      customerID={customerID}
      serviceCase={{ ...serviceCase, capabilities: { view: true, confirmQuote: true } }}
      quote={quote}
      locale={locale}
      track="legacy"
      control={control}
    />
  ) : null;
}
