import { type NextRequest } from "next/server";
import { v1Error, v1Json, v1Query } from "@/lib/api-v1";
import { findV1Guests } from "@/lib/api-v1-guests";
import { v1GuestQuery } from "@/lib/api-v1-schemas";
import { authorize } from "@/lib/permissions/authorize";

/** GET /api/v1/guests?email=…|phone=…: the guests with exactly this address or number. */
export async function GET(request: NextRequest) {
  const ctx = await authorize("api.guests.read", { api: true });
  if (ctx instanceof Response) return ctx;

  // A plus arrives as a space when it was not encoded: " 49 30 …" is +49 30 ….
  const params = new URLSearchParams(request.nextUrl.searchParams);
  for (const name of ["email", "phone"]) {
    const all = params.getAll(name);
    if (all.length === 1) params.set(name, (name === "phone" ? all[0].replace(/^ (?=\d)/, "+") : all[0]).trim());
  }
  const query = v1Query(params, v1GuestQuery);
  if (query instanceof Response) return query;
  const { email, phone } = query;
  if ((email === undefined) === (phone === undefined)) {
    return v1Error(400, "MISSING_PARAMETER", "Bitte geben Sie entweder email oder phone an.", { parameter: "email" });
  }
  return v1Json({ guests: await findV1Guests(ctx, email !== undefined ? { email } : { phone: phone! }) });
}
