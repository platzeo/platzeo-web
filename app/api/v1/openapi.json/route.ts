import { openApiDocument } from "@/lib/api-v1-openapi";

/** GET /api/v1/openapi.json: the description of this API. Public, the same for everybody. */
export async function GET() {
  return Response.json(openApiDocument(), {
    headers: { "Cache-Control": "public, max-age=3600", "Access-Control-Allow-Origin": "*" },
  });
}
