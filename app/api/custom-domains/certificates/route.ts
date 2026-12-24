import { z } from "zod";
import { apiError, readJson } from "@/lib/api-errors";
import { bearerRefusal } from "@/lib/cron";
import { certificateWishes, reportCertificate } from "@/lib/custom-domain";

/**
 * For the job on the server that gets the certificates of the restaurants'
 * own names. `Authorization: Bearer <CERTIFICATE_SECRET>`, a secret that
 * opens nothing else.
 *
 * GET answers every name that needs a certificate:
 *   { "domains": [{ "name": "alte-muehle.de",
 *                   "names": ["alte-muehle.de", "www.alte-muehle.de"],
 *                   "state": "certificate",
 *                   "expiresAt": null, "retryAt": null }] }
 * `names` belong on one certificate. "certificate" waits for its first one,
 * "active" has one, whose names may have changed. `expiresAt` is what was
 * reported last. After a failure the job waits until `retryAt`. A name that
 * is no longer listed needs no certificate any more.
 *
 * POST takes the result of one name and answers `{ name, state, retryAt }`:
 *   { "name": "…", "ok": true, "expiresAt": "2027-03-24T10:00:00Z" }
 * once nginx serves the certificate, new or renewed, or
 *   { "name": "…", "ok": false, "error": "…" }
 * after a failed attempt.
 */
const secret = () => process.env.CERTIFICATE_SECRET;

export async function GET(request: Request) {
  const refusal = bearerRefusal(request, secret());
  if (refusal) return refusal;
  return Response.json({ domains: await certificateWishes() });
}

const resultSchema = z.union([
  z.object({
    name: z.string().max(253),
    ok: z.literal(true),
    expiresAt: z.iso
      .datetime({ offset: true })
      .transform((value) => new Date(value))
      .refine((end) => end.getTime() > Date.now()),
  }),
  z.object({ name: z.string().max(253), ok: z.literal(false), error: z.string().max(4000) }),
]);

export async function POST(request: Request) {
  const refusal = bearerRefusal(request, secret());
  if (refusal) return refusal;
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const parsed = resultSchema.safeParse(body);
  if (!parsed.success) return apiError("INVALID_PARAMETER");
  const { name, ...result } = parsed.data;
  const now = await reportCertificate(name, result);
  return now ? Response.json({ name, ...now }) : apiError("NOT_FOUND");
}
