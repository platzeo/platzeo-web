import { z } from "zod";
import { readJson, validationError } from "@/lib/api-errors";
import { authorize } from "@/lib/permissions/authorize";
import { listVouchers } from "@/lib/vouchers/find";

const schema = z.object({ q: z.string().max(255).default(""), offset: z.number().int().min(0).max(100_000).default(0) });

/**
 * POST /api/admin/vouchers/search { q, offset }: what this restaurant sold,
 * or what a code, an address or a name finds. Not a GET: what is searched
 * for would stand in the log of the web server, and a code is money.
 */
export async function POST(request: Request) {
  const ctx = await authorize("vouchers.read");
  if (ctx instanceof Response) return ctx;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = schema.safeParse(body);
  if (!parsed.success) return validationError(parsed.error);
  return Response.json(await listVouchers(ctx, parsed.data.q, parsed.data.offset), { headers: { "Cache-Control": "no-store" } });
}
