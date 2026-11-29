import { headers } from "next/headers";
import { redirect, notFound } from "next/navigation";
import { supportPayload } from "@/server/support/auth";
import { authenticateCrm } from "@/server/crm/access";
import { FollowupWorkspace } from "@/components/crm/FollowupWorkspace";
export const dynamic = "force-dynamic";
export const metadata = { title: "跟进事项 · 华伴", robots: { index: false, follow: false } };
export default async function Page({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const query = await searchParams;
  if (
    Object.keys(query).some((k) => !["kind", "id"].includes(k)) ||
    !["client", "inquiry"].includes(String(query.kind)) ||
    typeof query.kind !== "string" ||
    typeof query.id !== "string" ||
    !/^[1-9]\d*$/.test(query.id) ||
    !Number.isSafeInteger(Number(query.id))
  )
    notFound();
  const p = await supportPayload();
  let viewerID: number;
  try {
    viewerID = Number((await authenticateCrm(p, await headers())).id);
  } catch {
    redirect("/admin/login");
  }
  return (
    <FollowupWorkspace
      viewerID={viewerID}
      context={{ kind: query.kind as "client" | "inquiry", id: Number(query.id) }}
    />
  );
}
