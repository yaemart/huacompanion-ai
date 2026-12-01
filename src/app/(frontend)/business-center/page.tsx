import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { supportAuth } from "@/server/support/auth";
import { isAdmin } from "@/cms/access";
import BusinessDesk from "@/components/business/BusinessDesk";
import { inquiryCaseID } from "@/lib/intake-case";
export const dynamic = "force-dynamic";
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<{ id?: string | string[]; access?: string | string[] }>;
}) {
  let staff;
  try {
    staff = (await supportAuth(await headers())).user;
  } catch {
    redirect("/admin/login");
  }
  const query = await searchParams;
  return (
    <BusinessDesk
      initialCaseID={inquiryCaseID(query.id)}
      initialAccessKind={query.access === "inquiry" ? "inquiry" : "service-case"}
      staffID={Number(staff.id)}
      administrator={isAdmin(staff)}
    />
  );
}
