import { financeHTTP, rejectedMethod } from "@/server/finance/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return financeHTTP(request, "staff", false, true);
}
export const POST = GET;
export function HEAD() {
  return rejectedMethod(false);
}
