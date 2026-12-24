import { eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { organisations } from "@/lib/db/schema";
import { apiError, readJson, validationError } from "@/lib/api-errors";
import { change, recordEvent } from "@/lib/events";
import { authorize, forbidden } from "@/lib/permissions/authorize";
import { twoFactorKey } from "@/lib/two-factor/key";
import { organisationTwoFactor } from "@/lib/two-factor/people";
import { hasTwoFactor } from "@/lib/two-factor/store";

/**
 * Whether everybody in the caller's own organisation needs a two-factor
 * login. There is no id in the request on purpose.
 *
 *   GET                 { required, without }  `without`: who has none yet
 *   PUT { required }    the same
 *
 * Switched on, it applies with the next request: whoever has no second step
 * reaches only its setup. Paired staff devices are not affected. The owner
 * needs one first, so nobody locks themselves into the setup by accident.
 */
export async function GET() {
  const ctx = await authorize("org.users.manage");
  if (ctx instanceof Response) return ctx;
  const state = ctx.orgId ? await organisationTwoFactor(ctx.orgId) : null;
  if (!state) return forbidden("org.users.manage");
  return Response.json(state, { headers: { "Cache-Control": "no-store" } });
}

export async function PUT(request: Request) {
  const ctx = await authorize("org.users.manage");
  if (ctx instanceof Response) return ctx;
  if (!ctx.orgId) return forbidden("org.users.manage");
  const body = await readJson(request);
  if (body instanceof Response) return body;
  const { required } = body;
  if (typeof required !== "boolean") {
    return validationError({ required: "Bitte geben Sie an, ob die Zwei-Faktor-Anmeldung Pflicht ist." });
  }
  if (required) {
    if (!twoFactorKey()) return apiError("TWO_FACTOR_UNAVAILABLE");
    if (!(await hasTwoFactor(ctx.user.id))) {
      return apiError("TWO_FACTOR_NOT_ON", {
        error: "Bitte richten Sie die Zwei-Faktor-Anmeldung zuerst für Ihr eigenes Konto ein.",
      });
    }
  }

  const before = await organisationTwoFactor(ctx.orgId);
  if (!before) return forbidden("org.users.manage");
  if (before.required === required) return Response.json(before);
  const [org] = await db
    .update(organisations)
    .set({ requireTwoFactor: required, updatedAt: new Date() })
    .where(eq(organisations.id, ctx.orgId))
    .returning({ id: organisations.id, name: organisations.name });
  await recordEvent(ctx, {
    action: "organisation.two_factor_rule.changed",
    restaurantId: null,
    organisationId: ctx.orgId,
    entity: { type: "organisation", id: org.id, label: org.name },
    changes: change("requireTwoFactor", before.required, required),
    // Open event streams of the team end and are authorised again.
    reauthorize: { everyone: true },
  });
  return Response.json({ ...before, required });
}
