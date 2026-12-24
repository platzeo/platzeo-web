import { z } from "zod";
import { reportError } from "@/lib/error-report";
import { PAGE_ROUTES } from "@/lib/error-report/page-routes";
import { getPublicRestaurant } from "@/lib/public-restaurant";
import { slugOfOwnName } from "@/lib/custom-domain/active";
import { rootOrigin } from "@/lib/restaurant-url";
import { bestMatch, compileRoutes } from "@/lib/route-allow";
import { clientIp, rateLimit } from "@/lib/security";
import { tenantSlugOfHost } from "@/lib/tenant-host";

const MAX_BYTES = 16 * 1024;
const MINUTE = 60_000;

const bodySchema = z.object({
  name: z.string().max(100).catch("Error"),
  message: z.string().max(1000).catch(""),
  stack: z.string().max(6000).catch(""),
  path: z.string().max(500).catch("/"),
  reference: z.string().max(20).optional().catch(undefined),
  restaurantId: z.string().max(40).nullish().catch(null),
  role: z.string().max(40).nullish().catch(null),
});

const PAGES = compileRoutes(PAGE_ROUTES);

/**
 * POST /api/client-errors
 *
 * An error in somebody's browser (lib/error-report/client.ts). Anybody can
 * call this, so it is small, limited per address and in total, and what it
 * passes on goes through the filter every report goes through. The limits are
 * kept in memory: a page that breaks because the database is away has to get
 * through as well.
 */
export async function POST(request: Request) {
  const refuse = (status: number) => new Response(null, { status, headers: { "Cache-Control": "no-store" } });

  if (Number(request.headers.get("content-length") ?? "0") > MAX_BYTES) return refuse(413);
  if (!rateLimit(`client-errors:${clientIp(request)}`, 10, MINUTE).ok) return refuse(429);
  if (!rateLimit("client-errors", 60, MINUTE).ok) return refuse(429);
  const text = await request.text();
  if (text.length > MAX_BYTES) return refuse(413);

  let body: z.infer<typeof bodySchema>;
  try {
    body = bodySchema.parse(JSON.parse(text));
  } catch {
    return refuse(400);
  }

  // The restaurant of a booking page is the one whose address it has.
  const host = request.headers.get("host");
  const slug = tenantSlugOfHost(host, new URL(rootOrigin()).host) ?? (await slugOfOwnName(host).catch(() => null));
  const restaurantId = slug
    ? ((await getPublicRestaurant(slug).catch(() => null))?.id ?? null)
    : (body.restaurantId ?? null);

  const { name, message, stack } = body;
  reportError(
    { name, message, stack },
    {
      source: "browser",
      route: bestMatch(PAGES, slug ? `/${slug}${body.path}` : body.path),
      restaurantId,
      role: body.role,
      reference: body.reference,
    },
  );
  return refuse(204);
}
