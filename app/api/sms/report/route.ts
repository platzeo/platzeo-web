import { apiError } from "@/lib/api-errors";
import { appBaseUrl } from "@/lib/security";
import { noteDelivery } from "@/lib/sms/report";
import { signedBySeven } from "@/lib/sms/seven";

/**
 * POST /api/sms/report: the delivery reports of seven.io (webhook "dlr").
 * To be registered there as <AUTH_URL>/api/sms/report, letter by letter:
 * the address is part of the signature. Anything but a 2xx, 3xx or 4xx is
 * sent again.
 */
export async function POST(request: Request) {
  // Also after sending was switched off: texts are still on their way.
  if (!process.env.SEVEN_SIGNING_KEY) return apiError("NOT_FOUND");
  const body = await request.text();
  if (!signedBySeven({ headers: request.headers, url: `${appBaseUrl()}/api/sms/report`, body })) return apiError("FORBIDDEN");
  let report: { webhook_event?: unknown; data?: { status?: unknown; foreign_id?: unknown } | null } | null;
  try {
    report = JSON.parse(body);
  } catch {
    return apiError("INVALID_JSON");
  }
  const { status, foreign_id } = report?.data ?? {};
  if (report?.webhook_event !== "dlr" || typeof status !== "string" || typeof foreign_id !== "string") {
    return Response.json({ status: "ignored" });
  }
  return Response.json({ status: await noteDelivery({ foreignId: foreign_id, status }) });
}
