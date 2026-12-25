import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { organisations, platformPlanEnum } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { API_ERRORS, apiError, fieldErrors, isUuid, readJson, validationError } from "@/lib/api-errors";
import { eraseOrganisation } from "@/lib/organisation/erase";
import { z } from "zod";
import { change, diff, recordEvent, touched } from "@/lib/events";
import { planLabel, restaurantsOverLimit } from "@/lib/events/billing";
import { applyRestaurantLimit } from "@/lib/billing/gate";
import { PLANS, isPlanId } from "@/lib/billing/plans";
import { isLiveSubscriptionStatus } from "@/lib/billing/state";

const ORG_NOT_FOUND = "Organisation nicht gefunden";

/** A Stripe subscription exists and has not ended: Stripe decides the plan. */
function hasLiveSubscription(org: typeof organisations.$inferSelect): boolean {
  return !!org.stripeSubscriptionId && isLiveSubscriptionStatus(org.stripeSubscriptionStatus);
}

// Only the fields this route writes. Billing columns of the organisation are
// changed by the billing code, never from here.
const organisationUpdateSchema = z.object({
  name: z
    .string("Bitte geben Sie einen Namen an.")
    .trim()
    .min(1, "Bitte geben Sie einen Namen an.")
    .max(255, "Der Name darf höchstens 255 Zeichen lang sein.")
    .optional(),
  plan: z.enum(platformPlanEnum.enumValues, "Bitte wählen Sie einen gültigen Tarif.").optional(),
  billingEmail: z
    .string("Bitte geben Sie eine Rechnungs-E-Mail-Adresse an.")
    .trim()
    .max(255, "Die E-Mail-Adresse darf höchstens 255 Zeichen lang sein.")
    .email("Bitte geben Sie eine gültige Rechnungs-E-Mail-Adresse an.")
    .optional(),
});

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("platform.organisations.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", { error: ORG_NOT_FOUND });

  const body = await readJson(request);
  if (body instanceof Response) return body;

  const parsed = organisationUpdateSchema.safeParse(body);
  if (!parsed.success) {
    const errors = fieldErrors(parsed.error);
    return validationError(errors, { error: Object.values(errors)[0] });
  }

  const updates: Partial<typeof organisations.$inferInsert> = { updatedAt: new Date() };
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.plan !== undefined) updates.plan = parsed.data.plan;
  if (parsed.data.billingEmail !== undefined) updates.billingEmail = parsed.data.billingEmail;

  const result = await db.transaction(async (tx) => {
    // Locked, so the plan and the restaurants it allows change together.
    const [before] = await tx
      .select()
      .from(organisations)
      .where(eq(organisations.id, id))
      .for("update");
    if (!before) return "missing" as const;

    const planChanges = updates.plan !== undefined && updates.plan !== before.plan;
    // With a running subscription the plan is what Stripe bills. Writing
    // another one here would give features nobody pays for (or take paid
    // ones away) until the next Stripe event puts the old plan back.
    if (planChanges && hasLiveSubscription(before)) return "subscription" as const;

    const overBefore = planChanges ? await restaurantsOverLimit(tx, id) : [];
    const [updated] = await tx
      .update(organisations)
      .set(updates)
      .where(eq(organisations.id, id))
      .returning();

    if (planChanges) {
      // The new plan's restaurant limit applies at once, as after a plan
      // change through billing: surplus restaurants go offline, none is
      // deleted, and a higher plan brings them back.
      const plan = isPlanId(updated.plan) ? updated.plan : "starter";
      await applyRestaurantLimit(
        tx,
        id,
        updated.billingExempt ? null : PLANS[plan].restaurantLimit,
      );
    }
    const overAfter = planChanges ? await restaurantsOverLimit(tx, id) : [];

    await recordEvent(
      ctx,
      {
        action: "platform.organisation.updated",
        restaurantId: null,
        organisationId: updated.id,
        entity: { type: "organisation", id: updated.id, label: updated.name },
        changes: [
          ...diff(before, updated, ["name"]),
          ...change("plan", planLabel(before.plan), planLabel(updated.plan)),
          // Which restaurants the new plan takes offline or brings back.
          ...change(
            "restaurantsOverLimit",
            overBefore.length > 0 ? overBefore : null,
            overAfter.length > 0 ? overAfter : null,
          ),
          ...touched(before, updated, ["billingEmail"]),
        ],
      },
      tx,
    );
    return { updated };
  });

  if (result === "missing") return apiError("NOT_FOUND", { error: ORG_NOT_FOUND });
  if (result === "subscription") {
    return apiError("PLAN_FOLLOWS_SUBSCRIPTION", {
      errors: { plan: "Der Tarif folgt dem laufenden Abonnement." },
    });
  }

  return Response.json(result.updated);
}

/**
 * DELETE /api/platform/organisations/[id]
 * Body: `{ confirmName }`, the organisation's name as typed by the admin.
 *
 * Deletes the organisation with its restaurants and all their data, and the
 * accounts that belong to nothing else (lib/organisation/erase.ts): the
 * tool for a customer's request for deletion (AGB § 18, S3PR-06). Refused
 * while a Stripe subscription is live (409 ORGANISATION_HAS_SUBSCRIPTION)
 * and without the exact name (400 ORGANISATION_NAME_MISMATCH). Writes one
 * platform log entry with counts and no personal data.
 */
export async function DELETE(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("platform.organisations.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return apiError("NOT_FOUND", { error: ORG_NOT_FOUND });

  // An empty body is a missing confirmation, not a broken request.
  const text = await request.text().catch(() => "");
  let body: unknown = {};
  if (text.trim() !== "") {
    try {
      body = JSON.parse(text);
    } catch {
      return apiError("INVALID_JSON");
    }
  }
  const typed = body && typeof body === "object" ? (body as { confirmName?: unknown }).confirmName : undefined;

  const result = await eraseOrganisation(ctx, id, typed);
  if (!result.ok) {
    if (result.reason === "not_found") return apiError("NOT_FOUND", { error: ORG_NOT_FOUND });
    if (result.reason === "subscription") return apiError("ORGANISATION_HAS_SUBSCRIPTION");
    if (result.reason === "payments") return apiError("ORGANISATION_HAS_PAYMENTS");
    if (result.reason === "vouchers") return apiError("ORGANISATION_HAS_VOUCHERS");
    return apiError("ORGANISATION_NAME_MISMATCH", {
      errors: { confirmName: API_ERRORS.ORGANISATION_NAME_MISMATCH.error },
    });
  }
  return Response.json({ success: true, deleted: result.counts });
}
