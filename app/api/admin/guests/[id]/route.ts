import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  auditLog,
  guests,
  reservations,
  tables as tablesSchema,
  loyaltyCards,
  loyaltyPrograms,
} from "@/lib/db/schema";
import { eq, and, desc, ne, sql } from "drizzle-orm";
import { authorize, notFound } from "@/lib/permissions/authorize";
import { z } from "zod";
import { leaveNewsletter, scheduleNewsletterDrain } from "@/lib/integrations/newsletter";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordEvent, touched, shortGuestName } from "@/lib/events";
import {
  isDeletedGuestEmail,
  isPlaceholderEmail,
  isSharedGuestEmail,
  phoneOnlyGuestEmail,
} from "@/lib/guest-placeholder";
import { isUuid } from "../_lib/export-data";
import { eraseGuest } from "../_lib/erase";
import { openBookingsMessage } from "../_lib/erase-text";

const guestUpdateSchema = z.object({
  firstName: z.string().trim().min(1).max(100).optional(),
  // May be empty: a caller or an imported guest can have one name only.
  lastName: z.string().trim().max(100).optional(),
  // "" takes the address away again (the guest is then known by phone).
  email: z.string().trim().toLowerCase().max(255).optional(),
  phone: z.string().trim().max(50).optional(),
  notes: z.string().max(5000).nullable().optional(),
  allergies: z.string().trim().max(500).nullable().optional(),
  vip: z.boolean().optional(),
  // Withdrawing the newsletter consent on the guest's word (MF-13). Staff
  // cannot give it: a consent comes from the guest's own tick.
  marketingConsent: z.literal(false).optional(),
});

const FIELD_MESSAGES: Record<string, string> = {
  firstName: "Bitte geben Sie einen Vornamen ein (höchstens 100 Zeichen).",
  lastName: "Der Nachname ist zu lang (höchstens 100 Zeichen).",
  email: "Bitte geben Sie eine gültige E-Mail-Adresse ein.",
  phone: "Die Telefonnummer ist zu lang (höchstens 50 Zeichen).",
  notes: "Die Notiz ist zu lang (höchstens 5000 Zeichen).",
  allergies: "Das Feld Allergien ist zu lang (höchstens 500 Zeichen).",
  marketingConsent: "Der Newsletter kann hier nur abbestellt werden.",
};

function invalid(field: string, message = FIELD_MESSAGES[field] ?? "Die Angaben sind unvollständig oder ungültig."): Response {
  return Response.json(
    { error: message, code: "INVALID", ...(field ? { errors: { [field]: message } } : {}) },
    { status: 400 },
  );
}

function isUniqueViolation(err: unknown): boolean {
  const code = (err as { code?: string; cause?: { code?: string } } | null)?.code
    ?? (err as { cause?: { code?: string } } | null)?.cause?.code;
  return code === "23505";
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("guests.read");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound("Gast nicht gefunden");

  const [guest] = await db
    .select()
    .from(guests)
    .where(and(eq(guests.id, id), eq(guests.restaurantId, ctx.restaurantId)))
    .limit(1);

  // The stand-in row of deleted guests is nobody's profile.
  if (!guest || isDeletedGuestEmail(guest.email)) {
    return notFound("Gast nicht gefunden");
  }

  const guestReservations = await db
    .select({
      reservation: reservations,
      table: tablesSchema,
    })
    .from(reservations)
    .leftJoin(
      tablesSchema,
      and(
        eq(reservations.tableId, tablesSchema.id),
        eq(tablesSchema.restaurantId, ctx.restaurantId),
      ),
    )
    .where(
      and(
        eq(reservations.guestId, guest.id),
        eq(reservations.restaurantId, ctx.restaurantId),
      ),
    )
    // Newest first: the next visit and the last one are what staff look for.
    .orderBy(desc(reservations.date), desc(reservations.time));

  const [card] = await db
    .select({
      id: loyaltyCards.id,
      cardNumber: loyaltyCards.cardNumber,
      status: loyaltyCards.status,
      stampCount: loyaltyCards.stampCount,
      pointsBalance: loyaltyCards.pointsBalance,
      redeemedCount: loyaltyCards.redeemedCount,
      issuedAt: loyaltyCards.issuedAt,
      lastUsedAt: loyaltyCards.lastUsedAt,
      expiresAt: loyaltyCards.expiresAt,
      programId: loyaltyPrograms.id,
      programMode: loyaltyPrograms.mode,
      programStampsRequired: loyaltyPrograms.stampsRequired,
      programRewardPointsCost: loyaltyPrograms.rewardPointsCost,
      programRewardTitle: loyaltyPrograms.rewardTitle,
      programUnitNameSingular: loyaltyPrograms.unitNameSingular,
      programUnitNamePlural: loyaltyPrograms.unitNamePlural,
    })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .where(
      and(
        eq(loyaltyCards.guestId, id),
        eq(loyaltyPrograms.restaurantId, ctx.restaurantId),
      ),
    )
    .limit(1);

  const loyaltyCard = card
    ? {
        id: card.id,
        cardNumber: card.cardNumber,
        status: card.status,
        stampCount: card.stampCount,
        pointsBalance: card.pointsBalance,
        redeemedCount: card.redeemedCount,
        issuedAt: card.issuedAt,
        lastUsedAt: card.lastUsedAt,
        expiresAt: card.expiresAt,
        program: {
          id: card.programId,
          mode: card.programMode,
          stampsRequired: card.programStampsRequired,
          rewardPointsCost: card.programRewardPointsCost,
          rewardTitle: card.programRewardTitle,
          unitNameSingular: card.programUnitNameSingular,
          unitNamePlural: card.programUnitNamePlural,
        },
      }
    : null;

  // A known guest who ticked the newsletter box at an online booking is not
  // subscribed (the address is not confirmed); the wish is an entry in the
  // activity log, which manager and host may not read. The record says it
  // for everybody who sees the guest (V2A-301). Older entries carry no
  // marker, only their wording.
  let newsletterWishAt: string | null = null;
  if (!guest.marketingConsent) {
    const [wish] = await db
      .select({ createdAt: auditLog.createdAt })
      .from(auditLog)
      .where(
        and(
          eq(auditLog.restaurantId, ctx.restaurantId),
          eq(auditLog.action, "guest.updated"),
          eq(auditLog.entityType, "guest"),
          eq(auditLog.entityId, guest.id),
          sql`(${auditLog.meta} ->> 'newsletterWish' = 'true' OR ${auditLog.summary} LIKE ${"Newsletter bei der Online-Buchung gewünscht%"})`,
        ),
      )
      .orderBy(desc(auditLog.createdAt))
      .limit(1);
    newsletterWishAt = wish ? wish.createdAt.toISOString() : null;
  }

  return Response.json({
    ...guest,
    newsletterWishAt,
    reservations: guestReservations.map((r) => ({
      ...r.reservation,
      table: r.table,
    })),
    loyaltyCard,
  });
}

export async function PUT(
  request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("guests.update");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  if (!isUuid(id)) return notFound("Gast nicht gefunden");
  const body = await request.json().catch(() => null);

  const parsed = guestUpdateSchema.safeParse(body);
  if (!parsed.success) {
    const field = String(parsed.error.issues[0]?.path[0] ?? "");
    return invalid(field);
  }

  const [existing] = await db
    .select({
      id: guests.id,
      // For the audit entry: which of these changed.
      firstName: guests.firstName,
      lastName: guests.lastName,
      email: guests.email,
      phone: guests.phone,
      notes: guests.notes,
      allergies: guests.allergies,
      vip: guests.vip,
      marketingConsent: guests.marketingConsent,
    })
    .from(guests)
    .where(and(eq(guests.id, id), eq(guests.restaurantId, ctx.restaurantId)))
    .limit(1);

  // The rows all walk-ins and all deleted guests share are not a person.
  if (!existing || isSharedGuestEmail(existing.email)) {
    return notFound("Gast nicht gefunden");
  }

  const { email: givenEmail, marketingConsent: newsletter, ...fields } = parsed.data;
  const changes: Partial<typeof guests.$inferInsert> = {
    ...fields,
    ...(fields.allergies !== undefined ? { allergies: fields.allergies || null } : {}),
  };
  // Withdrawn: the consent goes with its time and sentence (MF-13).
  if (newsletter === false) {
    Object.assign(changes, { marketingConsent: false, marketingConsentAt: null, marketingConsentText: null });
  }

  // The address. A guest without one is stored with a placeholder, which the
  // admin shows as empty: an empty field then means "still none".
  if (givenEmail !== undefined) {
    const hadAddress = !isPlaceholderEmail(existing.email);
    if (givenEmail === "") {
      if (hadAddress) {
        // Taken away: the guest is known by name and phone from now on.
        const key = phoneOnlyGuestEmail(
          fields.phone ?? existing.phone ?? "",
          fields.firstName ?? existing.firstName,
          fields.lastName ?? existing.lastName,
        );
        if (!key) {
          return invalid(
            "email",
            "Ohne E-Mail-Adresse braucht der Gast eine Telefonnummer. Bitte tragen Sie eine der beiden ein.",
          );
        }
        changes.email = key;
      }
    } else {
      if (!z.email().safeParse(givenEmail).success || isPlaceholderEmail(givenEmail)) return invalid("email");
      if (givenEmail !== existing.email.toLowerCase()) changes.email = givenEmail;
    }
  }

  const emailChanges = changes.email !== undefined && changes.email !== existing.email;
  if (emailChanges) {
    const [other] = await db
      .select({ firstName: guests.firstName, lastName: guests.lastName })
      .from(guests)
      .where(
        and(eq(guests.restaurantId, ctx.restaurantId), eq(guests.email, changes.email!), ne(guests.id, existing.id)),
      )
      .limit(1);
    if (other) return duplicateEmail(other);
  }

  let updated: typeof guests.$inferSelect | undefined;
  try {
    updated = await db.transaction(async (tx) => {
      if (newsletter === false) {
        await leaveNewsletter(tx, { ...existing, restaurantId: ctx.restaurantId, consented: existing.marketingConsent });
      }
      const [row] = await tx
        .update(guests)
        .set({
          ...changes,
          // A guest account was linked because it proved the old address.
          // With another address the link no longer holds; the account of
          // the new address links itself when it next signs in.
          ...(emailChanges ? { accountId: null } : {}),
          updatedAt: new Date(),
        })
        .where(and(eq(guests.id, id), eq(guests.restaurantId, ctx.restaurantId)))
        .returning();
      if (row && emailChanges) {
        await tx
          .update(loyaltyCards)
          .set({ accountId: null, updatedAt: new Date() })
          .where(eq(loyaltyCards.guestId, row.id));
      }
      return row;
    });
  } catch (err) {
    // Two requests with the same new address at the same moment.
    if (isUniqueViolation(err)) return duplicateEmail(null);
    throw err;
  }

  if (!updated) return notFound("Gast nicht gefunden");
  if (newsletter === false) scheduleNewsletterDrain();

  // Personal data: the entry says which fields changed, never their content.
  await recordEvent(ctx, {
    action: "guest.updated",
    entity: { type: "guest", id: updated.id, label: shortGuestName(updated) },
    changes: touched(existing, updated, ["firstName", "lastName", "email", "phone", "notes", "allergies", "vip", "marketingConsent"]),
  });

  dispatchWebhook({
    restaurantId: ctx.restaurantId,
    event: "guest.updated",
    data: { guest: updated },
  });

  return Response.json(updated);
}

function duplicateEmail(other: { firstName: string; lastName: string } | null): Response {
  const name = other ? `${other.firstName} ${other.lastName}`.trim() : "";
  const message = name
    ? `Diese E-Mail-Adresse ist bereits bei ${name} hinterlegt. Zwei Gäste können nicht dieselbe Adresse haben.`
    : "Diese E-Mail-Adresse ist bereits bei einem anderen Gast hinterlegt. Zwei Gäste können nicht dieselbe Adresse haben.";
  return Response.json({ error: message, code: "EMAIL_TAKEN", errors: { email: message } }, { status: 409 });
}

/**
 * Deletes the guest and takes the person out of everything that stays
 * (see ../_lib/erase.ts). Refused with 409 while a visit is still ahead.
 */
export async function DELETE(
  _request: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const ctx = await authorize("guests.delete");
  if (ctx instanceof Response) return ctx;

  const { id } = await params;
  const result = await eraseGuest(ctx, id);

  if (result.outcome === "not_found") return notFound("Gast nicht gefunden");
  if (result.outcome === "open") {
    return Response.json(
      { error: openBookingsMessage(result.open), code: "GUEST_HAS_OPEN_BOOKINGS", open: result.open },
      { status: 409 },
    );
  }
  return Response.json({ ok: true, anonymised: result.counts });
}
