import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import { organisations, platformPlanEnum, restaurants } from "@/lib/db/schema";
import { eq, sql } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { zodFieldErrors } from "@/lib/validations";
import { z } from "zod";
import { change, diff, recordEvent, touched } from "@/lib/events";
import { planLabel } from "@/lib/events/billing";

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

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "Ungültige Anfrage" }, { status: 400 });
  }

  const parsed = organisationUpdateSchema.safeParse(body);
  if (!parsed.success) {
    const errors = zodFieldErrors(parsed.error);
    return Response.json(
      { error: Object.values(errors)[0] ?? "Ungültige Eingabe", errors },
      { status: 400 },
    );
  }

  const updates: Partial<typeof organisations.$inferInsert> = { updatedAt: new Date() };
  if (parsed.data.name !== undefined) updates.name = parsed.data.name;
  if (parsed.data.plan !== undefined) updates.plan = parsed.data.plan;
  if (parsed.data.billingEmail !== undefined) updates.billingEmail = parsed.data.billingEmail;

  const [before] = await db.select().from(organisations).where(eq(organisations.id, id)).limit(1);

  const [updated] = await db
    .update(organisations)
    .set(updates)
    .where(eq(organisations.id, id))
    .returning();

  if (!updated) {
    return notFound("Organisation not found");
  }

  await recordEvent(ctx, {
    action: "platform.organisation.updated",
    restaurantId: null,
    organisationId: updated.id,
    entity: { type: "organisation", id: updated.id, label: updated.name },
    changes: [
      ...diff(before, updated, ["name"]),
      ...change("plan", planLabel(before?.plan), planLabel(updated.plan)),
      ...touched(before, updated, ["billingEmail"]),
    ],
  });

  return Response.json(updated);
}

export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("platform.organisations.manage");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;

  // Check if org has restaurants
  const [{ count }] = await db
    .select({ count: sql<number>`count(*)::int` })
    .from(restaurants)
    .where(eq(restaurants.orgId, id));

  if (count > 0) {
    return Response.json(
      { error: "Organisation hat noch Restaurants zugewiesen. Bitte zuerst alle Restaurants entfernen." },
      { status: 409 }
    );
  }

  const [deleted] = await db
    .delete(organisations)
    .where(eq(organisations.id, id))
    .returning();

  if (!deleted) {
    return notFound("Organisation not found");
  }

  await recordEvent(ctx, {
    action: "platform.organisation.deleted",
    restaurantId: null,
    organisationId: deleted.id,
    entity: { type: "organisation", id: deleted.id, label: deleted.name },
  });

  return Response.json({ success: true });
}
