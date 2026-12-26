import { financeHTTP, rejectedMethod } from "@/server/finance/http";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export function GET(request: Request) {
  return financeHTTP(request, "customer", true);
}
export function POST() {
  return rejectedMethod(true);
}
export const HEAD = POST;
export const PUT = HEAD;
export const PATCH = HEAD;
export const DELETE = HEAD;
export const OPTIONS = HEAD;
