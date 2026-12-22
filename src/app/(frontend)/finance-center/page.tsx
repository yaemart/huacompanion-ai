import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { FinanceDesk } from "@/components/finance/FinanceDesk";
import { authenticateFinance } from "@/server/finance/identity";
import { financeStorage } from "@/server/finance/storage";
import { supportPayload } from "@/server/support/auth";
import { deliveryEnvironmentMatches } from "@/server/delivery/transaction";
import { CrmError } from "@/lib/crm";
import { inquiryCaseID } from "@/lib/intake-case";
import "./desk.css";
export const dynamic = "force-dynamic";
export const metadata = {
  title: "财务工作台 · 华伴",
  robots: { index: false, follow: false },
  referrer: "no-referrer" as const,
};
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[] }>;
}) {
  if (!deliveryEnvironmentMatches()) notFound();
  const p = await supportPayload();
  try {
    await financeStorage(p, true, async () => undefined);
  } catch {
    notFound();
  }
  let actorID;
  try {
    actorID = Number((await authenticateFinance(p, await headers())).id);
  } catch (e) {
    if (!(e instanceof CrmError) || ![401, 403].includes(e.status)) throw e;
  }
  const id = inquiryCaseID((await searchParams).id);
  return <FinanceDesk actorID={actorID} caseID={id} />;
}
