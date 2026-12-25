import { openApiDocument } from "@/lib/api-v1-openapi";
import { paymentsConfigured } from "@/lib/payments/config";

export const dynamic = "force-dynamic";

/** GET /api/v1/openapi.json: the description of this API. Public, the same for everybody. */
export async function GET() {
  return Response.json(openApiDocument({ payments: paymentsConfigured() }), {
    headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" },
  });
}
