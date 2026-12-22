import { financeHTTP, rejectedMethod } from "@/server/finance/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return financeHTTP(request, "customer", false, true);
}
export function POST() {
  return rejectedMethod(true);
}
export const HEAD = POST;
