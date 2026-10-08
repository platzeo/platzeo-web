import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, guests } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { markCardUpdatedAndNotify } from "@/lib/loyalty/apns";
import { todayStr } from "@/lib/dates";
import { recordEvent, diff, touched, shortGuestName } from "@/lib/events";
import { z } from "zod";

/** The card holder as audit entries name them: "A. Müller". Never fails the request. */
async function holderLabel(guestId: string, restaurantId: string) {
  try {
    const [guest] = await db
      .select({ firstName: guests.firstName, lastName: guests.lastName })
      .from(guests)
      .where(and(eq(guests.id, guestId), eq(guests.restaurantId, restaurantId)))
      .limit(1);
    return shortGuestName(guest);
  } catch {
    return shortGuestName(null);
  }
}

async function loadCard(id: string, restaurantId: string) {
  const [row] = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .where(and(eq(loyaltyCards.id, id), eq(loyaltyPrograms.restaurantId, restaurantId)))
    .limit(1);
  return row;
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("loyalty.read");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;
  const { id } = await params;

  const row = await loadCard(id, restaurantId);
  if (!row) return notFound("Not found");

  const [guest] = await db
    .select({ firstName: guests.firstName, lastName: guests.lastName, email: guests.email })
    .from(guests)
    .where(and(eq(guests.id, row.card.guestId), eq(guests.restaurantId, restaurantId)))
    .limit(1);

  return Response.json({ ...row.card, guest });
}

const patchSchema = z.object({
  status: z.enum(["active", "blocked", "expired"]).optional(),
  expiresAt: z.union([z.string().datetime(), z.null()]).optional(),
  adminNotes: z.union([z.string().max(2000), z.null()]).optional(),
});

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("loyalty.cards.update");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;

  const existing = await loadCard(id, ctx.restaurantId);
  if (!existing) return notFound("Not found");

  const body: unknown = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload", issues: parsed.error.issues }, { status: 400 });
  }

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (parsed.data.status !== undefined) patch.status = parsed.data.status;
  if (parsed.data.expiresAt !== undefined) {
    patch.expiresAt = parsed.data.expiresAt === null ? null : new Date(parsed.data.expiresAt);
  }
  if (parsed.data.adminNotes !== undefined) patch.adminNotes = parsed.data.adminNotes;

  const [updated] = await db
    .update(loyaltyCards)
    .set(patch)
    .where(and(eq(loyaltyCards.id, id), eq(loyaltyCards.programId, existing.program.id)))
    .returning();

  if (updated) {
    await recordEvent(ctx, {
      action: "loyalty.card.updated",
      entity: {
        type: "loyalty_card",
        id: updated.id,
        label: await holderLabel(updated.guestId, ctx.restaurantId),
      },
      changes: [
        ...diff(existing.card, updated, ["status", "expiresAt"]),
        ...touched(existing.card, updated, ["adminNotes"]),
      ],
    });
  }

  // Status / expiry changes must reach the wallets: Apple re-fetches the pass
  // (and gets a 410 for non-active cards), the Google object flips its state.
  void markCardUpdatedAndNotify(id);

  return Response.json(updated);
}

/**
 * Soft delete. The status enum has no "deleted" value, so the card is
 * blocked instead of removed: the ledger and wallet registrations stay
 * intact, Apple gets a 410 on next fetch and the Google object goes
 * INACTIVE. A hard delete would leave passes in the wild whose serials
 * we can no longer answer for.
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("loyalty.cards.delete");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;

  const existing = await loadCard(id, ctx.restaurantId);
  if (!existing) return notFound("Not found");

  // The note is read by the restaurant: its day, not the UTC day.
  const stamp = todayStr();
  const marker = `[${stamp}] Karte gelöscht (gesperrt)`;
  const adminNotes = existing.card.adminNotes
    ? `${existing.card.adminNotes}\n${marker}`
    : marker;

  await db
    .update(loyaltyCards)
    .set({ status: "blocked", adminNotes, updatedAt: new Date() })
    .where(and(eq(loyaltyCards.id, id), eq(loyaltyCards.programId, existing.program.id)));

  await recordEvent(ctx, {
    action: "loyalty.card.deleted",
    entity: {
      type: "loyalty_card",
      id,
      label: await holderLabel(existing.card.guestId, ctx.restaurantId),
    },
  });

  void markCardUpdatedAndNotify(id);

  return Response.json({ ok: true, softDeleted: true, status: "blocked" });
}
