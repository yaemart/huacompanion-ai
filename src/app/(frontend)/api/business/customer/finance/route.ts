import { financeHTTP, rejectedMethod } from "@/server/finance/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return financeHTTP(request, "customer");
}
export function POST(request: Request) {
  return financeHTTP(request, "customer");
}
export function HEAD() {
  return rejectedMethod(false);
}
export const PUT = HEAD;
export const PATCH = HEAD;
export const DELETE = HEAD;
export const OPTIONS = HEAD;
