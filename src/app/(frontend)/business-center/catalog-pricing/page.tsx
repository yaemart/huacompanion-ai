import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { isAdmin, isManager, relationID } from "@/cms/access";
import VersionEditor from "@/components/catalog-pricing/VersionEditor";
import { supportAuth } from "@/server/support/auth";

export const dynamic = "force-dynamic";

export default async function CatalogPricingPage() {
  let staff;
  try {
    staff = (await supportAuth(await headers())).user;
  } catch {
    redirect("/admin/login");
  }
  if (!isManager(staff)) notFound();
  const rawTeamID = relationID(staff.team);
  const parsedTeamID = typeof rawTeamID === "number" ? rawTeamID : Number(rawTeamID);
  const teamID = Number.isSafeInteger(parsedTeamID) && parsedTeamID > 0 ? parsedTeamID : undefined;
  return (
    <VersionEditor
      key={String(staff.id)}
      staffID={Number(staff.id)}
      initialTeamID={isAdmin(staff) ? undefined : teamID}
      administrator={isAdmin(staff)}
      observedAt={new Date().toISOString()}
    />
  );
}
