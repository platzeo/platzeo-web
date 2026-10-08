import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, guests } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { markCardUpdatedAndNotify } from "@/lib/loyalty/apns";
import { todayStr } from "@/lib/dates";
import { cardFields } from "@/lib/loyalty/card-fields";
import { isUuid } from "@/lib/loyalty/card-state";
import { CARD_NOT_FOUND, unreadableBodyResponse, validationResponse } from "@/lib/loyalty/messages";
import { findCardById, staffCardView } from "@/lib/loyalty/staff-view";
import { recordEvent, change, diff, touched, shortGuestName } from "@/lib/events";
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
  // Not a uuid: no card has that id, and the database would refuse the query.
  if (!isUuid(id)) return undefined;
  const [row] = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .where(and(eq(loyaltyCards.id, id), eq(loyaltyPrograms.restaurantId, restaurantId)))
    .limit(1);
  return row;
}

/**
 * One card with its programme, its holder and what it can redeem: the same
 * answer the scan gives. The QR token, the link to the guest's card page and
 * the guest's contact data are only sent to roles with `loyalty.export`, the
 * rule of the card list.
 */
export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("loyalty.read");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;

  const row = isUuid(id) ? await findCardById(ctx.restaurantId, id) : null;
  if (!row) return notFound(CARD_NOT_FOUND);

  return Response.json(await staffCardView(row, { canExport: ctx.can("loyalty.export") }));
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
  if (!existing) return notFound(CARD_NOT_FOUND);

  const body: unknown = await req.json().catch(() => undefined);
  if (body === undefined) return unreadableBodyResponse();
  const parsed = patchSchema.safeParse(body);
  if (!parsed.success) {
    return validationResponse(parsed.error.issues, {
      status: "Status",
      expiresAt: "Gültig bis",
      adminNotes: "Interne Notiz",
    });
  }

  // A card whose date has passed cannot be used whatever its status says, so
  // "Freigeben" would change nothing: it needs a new date first (or none).
  if (parsed.data.status === "active") {
    const expiresAt =
      parsed.data.expiresAt === undefined
        ? existing.card.expiresAt
        : parsed.data.expiresAt === null
          ? null
          : new Date(parsed.data.expiresAt);
    if (expiresAt && expiresAt.getTime() < Date.now()) {
      return Response.json(
        {
          error:
            "Das Ablaufdatum der Karte liegt in der Vergangenheit. Bitte zuerst ein neues Datum speichern, dann lässt sie sich freigeben.",
          code: "CARD_EXPIRED",
        },
        { status: 409 },
      );
    }
  }

  const patch: Record<string, unknown> = { updatedAt: new Date() };
  if (parsed.data.status !== undefined) patch.status = parsed.data.status;
  if (parsed.data.expiresAt !== undefined) {
    patch.expiresAt = parsed.data.expiresAt === null ? null : new Date(parsed.data.expiresAt);
    // A new date (or none) in the future makes a card usable again that had
    // only run out; a blocked card stays blocked.
    if (
      parsed.data.status === undefined &&
      existing.card.status === "expired" &&
      (patch.expiresAt === null || (patch.expiresAt as Date).getTime() > Date.now())
    ) {
      patch.status = "active";
    }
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

  // Without the QR token and the wallet ids.
  return Response.json(updated ? cardFields(updated) : null);
}

/**
 * Blocks the card. Nothing is deleted, whatever the method says: the ledger
 * and the wallet registrations stay, Apple gets a 410 on its next fetch and
 * the Google object goes INACTIVE. A real delete would leave passes in the
 * wild whose serials we can no longer answer for; a guest's data is removed
 * by deleting the guest (app/api/admin/guests/_lib/erase.ts).
 *
 * The admin page no longer calls this: "Sperren" there is the PATCH above
 * and does the same. The route stays for clients that still send DELETE,
 * and it says what it did: the note and the audit entry read "gesperrt",
 * not "gelöscht".
 */
export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const ctx = await authorize("loyalty.cards.delete");
  if (ctx instanceof Response) return ctx;
  const { id } = await params;

  const existing = await loadCard(id, ctx.restaurantId);
  if (!existing) return notFound(CARD_NOT_FOUND);

  // The note is read by the restaurant: its day, not the UTC day.
  const stamp = todayStr();
  const marker = `[${stamp}] Karte gesperrt`;
  const adminNotes = existing.card.adminNotes
    ? `${existing.card.adminNotes}\n${marker}`
    : marker;

  await db
    .update(loyaltyCards)
    .set({ status: "blocked", adminNotes, updatedAt: new Date() })
    .where(and(eq(loyaltyCards.id, id), eq(loyaltyCards.programId, existing.program.id)));

  // The same entry "Sperren" writes: the status changed, the note was touched.
  await recordEvent(ctx, {
    action: "loyalty.card.updated",
    entity: {
      type: "loyalty_card",
      id,
      label: await holderLabel(existing.card.guestId, ctx.restaurantId),
    },
    changes: [
      ...change("status", existing.card.status, "blocked"),
      ...touched(existing.card, { adminNotes }, ["adminNotes"]),
    ],
  });

  void markCardUpdatedAndNotify(id);

  return Response.json({ ok: true, softDeleted: true, status: "blocked" });
}
