import { deliveryEnvironmentMatches } from "@/server/delivery/transaction";
import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { quoteSnapshotReleased } from "@/server/business/quote-v3-release";
import { supportAuth } from "@/server/support/auth";
import { isAdmin } from "@/cms/access";
import InquiryAccessDesk from "@/components/customer/InquiryAccessDesk";
import BusinessDesk from "@/components/business/BusinessDesk";
import { inquiryCaseID } from "@/lib/intake-case";
export const dynamic = "force-dynamic";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{
    id?: string | string[];
    access?: string | string[];
    recoverInquiry?: string | string[];
    inquiryID?: string | string[];
  }>;
}) {
  let auth;
  try {
    auth = await supportAuth(await headers());
  } catch {
    redirect("/admin/login");
  }
  const staff = auth.user;
  const query = await searchParams;
  if (Object.hasOwn(query, "inquiryID")) {
    const inquiryID = inquiryCaseID(query.inquiryID);
    if (
      !inquiryID ||
      inquiryID > 2147483647 ||
      Object.keys(query).some((key) => key !== "inquiryID")
    )
      notFound();
    return (
      <InquiryAccessDesk
        key={String(staff.id) + ":" + inquiryID}
        inquiryID={inquiryID}
        staffID={Number(staff.id)}
        administrator={isAdmin(staff)}
      />
    );
  }
  const recoveryInquiryID = inquiryCaseID(query.recoverInquiry);
  return (
    <BusinessDesk
      deliveryEnabled={deliveryEnvironmentMatches()}
      quoteRecoveryEnabled={await quoteSnapshotReleased(auth.p)}
      initialCaseID={inquiryCaseID(query.id)}
      initialAccessKind={query.access === "inquiry" ? "inquiry" : "service-case"}
      initialRecoveryInquiryID={
        recoveryInquiryID && recoveryInquiryID <= 2147483647 ? recoveryInquiryID : undefined
      }
      staffID={Number(staff.id)}
      administrator={isAdmin(staff)}
    />
  );
}
