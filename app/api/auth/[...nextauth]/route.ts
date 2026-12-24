import type { NextRequest } from "next/server";
import { handlers } from "@/lib/auth";
import { withoutEarlyRenewal } from "@/lib/session-renewal";

export const { POST } = handlers;

export async function GET(request: NextRequest) {
  const response = await handlers.GET(request);
  return request.nextUrl.pathname === "/api/auth/session" ? withoutEarlyRenewal(request, response) : response;
}
