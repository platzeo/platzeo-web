import crypto from "node:crypto";
import { eq, and, isNotNull, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  guests,
  guestAccounts,
  loyaltyCards,
  loyaltyPrograms,
  loyaltyTransactions,
  restaurants,
} from "@/lib/db/schema";
import { cardNumberSuffix, loyaltyQrToken, findUniqueShortHash } from "./short-hash";
import { upsertLoyaltyClass, upsertLoyaltyObject } from "./google-pass";
import { defaultExpiry } from "./expiry";
import { queueCardMail } from "./card-mail";
import { LoyaltyWriteError } from "./write-guards";
import { dispatchWebhook } from "@/lib/webhooks";
import { recordEvent, change, touched, shortGuestName, type EventBy } from "@/lib/events";

function shortHashSecret(): string {
  const secret = process.env.LOYALTY_SHORT_HASH_SECRET;
  if (!secret) throw new Error("LOYALTY_SHORT_HASH_SECRET is not set");
  return secret;
}

type ProgramRow = typeof loyaltyPrograms.$inferSelect;

async function findLoyaltyProgram(restaurantId: string): Promise<ProgramRow | null> {
  const [existing] = await db
    .select()
    .from(loyaltyPrograms)
    .where(eq(loyaltyPrograms.restaurantId, restaurantId))
    .limit(1);
  return existing ?? null;
}

/** The values a first programme row is created with. */
async function newProgramValues(restaurantId: string) {
  const [restaurant] = await db
    .select({ id: restaurants.id, name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  if (!restaurant) throw new Error("Restaurant not found");

  const slug = await findUniqueShortHash(
    restaurant.name,
    restaurant.id,
    shortHashSecret(),
    async (candidate) => {
      const [clash] = await db
        .select({ id: loyaltyPrograms.id })
        .from(loyaltyPrograms)
        .where(eq(loyaltyPrograms.slug, candidate))
        .limit(1);
      return !clash;
    }
  );
  return { restaurantId, slug, active: false };
}

/**
 * Ensure the restaurant has a program row. Creates one in inactive state
 * with a deterministic 6-char slug the first time it's asked for. For writes
 * only: a page that just shows the programme uses `readLoyaltyProgram`.
 */
export async function ensureLoyaltyProgram(restaurantId: string): Promise<ProgramRow> {
  const existing = await findLoyaltyProgram(restaurantId);
  if (existing) return existing;

  // Two requests can get here together (the page loads programme, cards and
  // rewards at once). Both rows carry the same restaurant and the same
  // generated slug, and either unique index may be the one that reports the
  // clash, so no index is named: the loser reads the winner's row instead of
  // failing with a 500. A slug taken by another restaurant in the meantime
  // leaves no row to read; the next round draws a new slug.
  for (let attempt = 0; attempt < 3; attempt++) {
    const [created] = await db
      .insert(loyaltyPrograms)
      .values(await newProgramValues(restaurantId))
      .onConflictDoNothing()
      .returning();
    if (created) return created;
    const raced = await findLoyaltyProgram(restaurantId);
    if (raced) return raced;
  }
  throw new Error("Loyalty programme lookup failed after insert");
}

class ProgramPreview extends Error {
  constructor(readonly row: ProgramRow) {
    super("preview");
  }
}

/**
 * The programme as a page shows it, without creating anything: opening
 * "Treueprogramm" is a read, also for platform support looking at a
 * restaurant read-only. A restaurant that has no programme yet gets the row
 * it would start with (inactive, the column defaults): it is inserted in a
 * transaction that is rolled back, so the database fills in the defaults and
 * nothing stays behind. The first save creates the real row
 * (`ensureLoyaltyProgram`).
 */
export async function readLoyaltyProgram(restaurantId: string): Promise<ProgramRow> {
  const existing = await findLoyaltyProgram(restaurantId);
  if (existing) return existing;

  const values = await newProgramValues(restaurantId);
  try {
    await db.transaction(async (tx) => {
      const [row] = await tx
        .insert(loyaltyPrograms)
        .values(values)
        .onConflictDoNothing()
        .returning();
      // Throwing rolls the insert back; the row travels out with the error.
      if (row) throw new ProgramPreview(row);
    });
  } catch (err) {
    if (err instanceof ProgramPreview) return err.row;
    throw err;
  }
  // Somebody created the programme in the same moment.
  const raced = await findLoyaltyProgram(restaurantId);
  if (!raced) throw new Error("Loyalty programme lookup failed");
  return raced;
}

export interface IssueCardInput {
  restaurantId: string;
  email: string;
  firstName: string;
  lastName: string;
  phone?: string;
  /**
   * When true the issuer (admin) has confirmed guest consent. Required for
   * admin-initiated issuance where the guest didn't personally click submit.
   */
  consent: boolean;
  /**
   * The sentence the consent was given to, stored on a new card with the
   * moment (lib/consent-text.ts, migration 0069).
   */
  consentText?: string | null;
  /** Head-start stamps / points to set on the new card. */
  initialStamps?: number;
  initialPoints?: number;
  /** Override the program's default expiry (ISO string or Date). Pass null to force no expiry. */
  expiresAt?: Date | null;
  /** Internal staff note attached to the card. */
  adminNotes?: string | null;
  /**
   * Who creates the card, for the audit entry: the context of the staff
   * member who issues it, or "guest" when the guest signs up on the public
   * page. Left out: nothing is recorded.
   */
  by?: EventBy | "guest";
  /**
   * The mail with the card, queued together with it: for a new card only, or
   * also when the guest had one already. Left out: none.
   */
  mail?: "new" | "always";
}

export interface IssuedCard {
  cardId: string;
  cardNumber: string;
  qrToken: string;
  programSlug: string;
  guestId: string;
  accountId: string | null;
  created: boolean;
  /** The holder as stored: for a guest who was known already, not what was typed now. */
  firstName: string;
  lastName: string;
}

/**
 * Find-or-create a per-restaurant guest, auto-link to a matching
 * guest_account if one exists, then create (or return existing) loyalty
 * card. A newly created card is recorded here (see `by`), in the same
 * transaction; callers do not write an audit entry of their own.
 */
export async function issueCard(input: IssueCardInput): Promise<IssuedCard> {
  if (!input.consent) {
    throw new LoyaltyWriteError(400, "Ohne die Zustimmung des Gastes kann keine Karte ausgegeben werden.");
  }

  const program = await ensureLoyaltyProgram(input.restaurantId);
  if (!program.active) {
    throw new LoyaltyWriteError(
      409,
      "Das Treueprogramm ist ausgeschaltet. Schalten Sie es ein, um Karten auszugeben.",
    );
  }

  const email = input.email.trim().toLowerCase();

  // Everything below runs in one transaction so two concurrent signups for
  // the same guest cannot both allocate a card / card number. Unique
  // indexes (guests_restaurant_email_idx, loyalty_cards_program_guest_idx)
  // are the arbiter: the loser's insert is a no-op and it re-selects the
  // winner's row, which keeps the call idempotent.
  const result = await db.transaction(async (tx) => {
    // Look up the cross-restaurant guest account. Only an account whose
    // address has been proven gets the card: anyone can register an address
    // that is not theirs. An unverified account is linked when it verifies
    // (linkGuestRecordsToAccount in lib/guest-auth.ts).
    let accountId: string | null = null;
    const [account] = await tx
      .select({ id: guestAccounts.id })
      .from(guestAccounts)
      .where(and(eq(guestAccounts.email, email), isNotNull(guestAccounts.emailVerifiedAt)))
      .limit(1);
    if (account) accountId = account.id;

    // Find-or-create the per-restaurant guest row
    const guestWhere = and(eq(guests.restaurantId, input.restaurantId), eq(guests.email, email));
    let [guest] = await tx.select().from(guests).where(guestWhere).limit(1);
    let guestCreated = false;
    if (!guest) {
      const [inserted] = await tx
        .insert(guests)
        .values({
          restaurantId: input.restaurantId,
          firstName: input.firstName,
          lastName: input.lastName,
          email,
          phone: input.phone ?? "",
          accountId,
        })
        .onConflictDoNothing({ target: [guests.restaurantId, guests.email] })
        .returning();
      if (inserted) {
        guest = inserted;
        guestCreated = true;
      } else {
        [guest] = await tx.select().from(guests).where(guestWhere).limit(1);
      }
      if (!guest) throw new Error("Guest lookup failed after insert");
    }
    if (!guest.accountId && accountId) {
      await tx
        .update(guests)
        .set({ accountId, updatedAt: new Date() })
        .where(eq(guests.id, guest.id));
    }
    const guestId = guest.id;

    // If card already exists for this (program, guest), return it
    const cardWhere = and(eq(loyaltyCards.programId, program.id), eq(loyaltyCards.guestId, guestId));
    const [existingCard] = await tx.select().from(loyaltyCards).where(cardWhere).limit(1);
    if (existingCard) {
      if (input.mail === "always") await queueCardMail(tx, { id: existingCard.id, restaurantId: input.restaurantId });
      return { card: existingCard, created: false, guest, guestCreated, accountId };
    }

    // Allocate the next card number atomically (UPDATE ... RETURNING)
    const [seq] = await tx
      .update(loyaltyPrograms)
      .set({ cardSequence: sql`${loyaltyPrograms.cardSequence} + 1`, updatedAt: new Date() })
      .where(eq(loyaltyPrograms.id, program.id))
      .returning({ cardSequence: loyaltyPrograms.cardSequence });
    const nextSequence = seq?.cardSequence ?? (program.cardSequence ?? 0) + 1;

    const cardNumber = `${program.slug}-${String(nextSequence).padStart(4, "0")}-${cardNumberSuffix(4)}`;
    const qrToken = loyaltyQrToken();
    const appleSerialNumber = crypto.randomUUID();
    // "6 Monate" are six calendar months, up to the end of that day on the
    // restaurant's clock.
    const expiresAt =
      input.expiresAt !== undefined ? input.expiresAt : defaultExpiry(program.expiryMonths);

    // A bonus that was set for points must not fill a stamp card (or two):
    // on a stamp card it always stays below a full card.
    const welcomeStamps =
      program.mode === "stamp"
        ? Math.min(program.welcomeBonus ?? 0, Math.max(0, program.stampsRequired - 1))
        : 0;
    const welcomePoints = program.mode === "points" ? (program.welcomeBonus ?? 0) : 0;
    const stampCount = Math.max(0, (input.initialStamps ?? 0) + welcomeStamps);
    const pointsBalance = Math.max(0, (input.initialPoints ?? 0) + welcomePoints);

    const [card] = await tx
      .insert(loyaltyCards)
      .values({
        programId: program.id,
        guestId,
        accountId,
        cardNumber,
        qrToken,
        appleSerialNumber,
        expiresAt,
        stampCount,
        pointsBalance,
        adminNotes: input.adminNotes ?? null,
        consentAt: new Date(),
        consentText: input.consentText ?? null,
      })
      .onConflictDoNothing({ target: [loyaltyCards.programId, loyaltyCards.guestId] })
      .returning();
    if (card) {
      // What a new card starts with stands in its history like every later
      // change: the welcome bonus, and the head start staff gave it. Without
      // these rows a card issued with 3 stamps showed 4 (one is the bonus)
      // and no entry that explains either. Booked as corrections, so they
      // are no visit: they start no cooldown and count against no daily limit.
      const opening = [
        { delta: program.mode === "stamp" ? welcomeStamps : welcomePoints, note: "Willkommensbonus" },
        {
          delta: Math.max(0, (program.mode === "stamp" ? input.initialStamps : input.initialPoints) ?? 0),
          note: "Startguthaben bei der Ausgabe",
        },
      ].filter((row) => row.delta > 0);
      if (opening.length > 0) {
        await tx
          .insert(loyaltyTransactions)
          .values(opening.map((row) => ({ cardId: card.id, type: "adjust" as const, ...row })));
      }

      if (input.by) {
        const balance = program.mode === "stamp" ? card.stampCount : card.pointsBalance;
        const changes = [
          ...(balance > 0 ? change("balance", null, balance) : []),
          ...(input.expiresAt ? change("expiresAt", null, card.expiresAt) : []),
          ...touched({}, { adminNotes: input.adminNotes }, ["adminNotes"]),
        ];
        await recordEvent(
          input.by === "guest" ? { guest } : input.by,
          {
            action: input.by === "guest" ? "loyalty.card.signup" : "loyalty.card.issued",
            restaurantId: input.restaurantId,
            entity: { type: "loyalty_card", id: card.id, label: shortGuestName(guest) },
            ...(changes.length > 0 ? { changes } : {}),
          },
          tx,
        );
      }
      if (input.mail) {
        await queueCardMail(tx, { id: card.id, restaurantId: input.restaurantId }, { selfSignup: input.by === "guest" });
      }
      return { card, created: true, guest, guestCreated, accountId };
    }

    // Lost the race against a concurrent issue for the same guest.
    const [raced] = await tx.select().from(loyaltyCards).where(cardWhere).limit(1);
    if (!raced) throw new Error("Card lookup failed after insert");
    if (input.mail === "always") await queueCardMail(tx, { id: raced.id, restaurantId: input.restaurantId });
    return { card: raced, created: false, guest, guestCreated, accountId };
  });

  const { card, created, guest, guestCreated, accountId } = result;

  if (guestCreated) {
    dispatchWebhook({
      restaurantId: input.restaurantId,
      event: "guest.created",
      data: { guest },
    });
  }

  if (created) {
    // Nothing goes to Google here (MF-01): the guest's name and card reach
    // Google Wallet only when the guest taps "Zu Google Wallet hinzufügen"
    // (app/api/[slug]/loyalty/cards/[id]/google-save/route.ts).
    dispatchWebhook({
      restaurantId: input.restaurantId,
      event: "loyalty.card.created",
      data: { card },
    });
  }

  return {
    cardId: card.id,
    cardNumber: card.cardNumber,
    qrToken: card.qrToken,
    programSlug: program.slug,
    guestId: guest.id,
    accountId,
    created,
    firstName: guest.firstName,
    lastName: guest.lastName,
  };
}

/**
 * Push the card to Google Wallet (class + object). Safe to re-run; upserts.
 *
 * Only the guest's tap on "Zu Google Wallet hinzufügen" (the google-save
 * route) may send a card that is not at Google yet. Every other caller
 * passes `onlyIfSaved`: then a card without a Google object is left alone
 * and nothing is sent (MF-01), and a card the guest has saved gets its new
 * balance and state.
 *
 * Returns the Google object id, or null when nothing was sent.
 */
export async function syncGoogleWallet(
  cardId: string,
  opts: { onlyIfSaved?: boolean } = {},
): Promise<string | null> {
  const row = await db
    .select({
      card: loyaltyCards,
      program: loyaltyPrograms,
      restaurant: restaurants,
      guest: guests,
    })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
    .where(eq(loyaltyCards.id, cardId))
    .limit(1);
  if (!row.length) throw new Error("Card not found");
  const { card, program, restaurant, guest } = row[0];
  if (opts.onlyIfSaved && !card.googleObjectId) return null;

  const classId =
    program.googleClassId ??
    (await upsertLoyaltyClass({
      programId: program.id,
      slug: program.slug,
      restaurantName: restaurant.name,
      primaryColor: program.primaryColor ?? restaurant.primaryColor ?? "#14422b",
      logoUrl: program.logoUrl ?? restaurant.logoUrl ?? null,
      rewardTitle: program.rewardTitle,
      rewardDescription: program.rewardDescription ?? null,
      terms: program.terms ?? null,
    }));
  if (!program.googleClassId) {
    await db
      .update(loyaltyPrograms)
      .set({ googleClassId: classId, googleClassPublishedAt: new Date(), updatedAt: new Date() })
      .where(eq(loyaltyPrograms.id, program.id));
  }

  const objectId = await upsertLoyaltyObject({
    classId,
    cardId: card.id,
    cardNumber: card.cardNumber,
    qrToken: card.qrToken,
    guestName: `${guest.firstName} ${guest.lastName}`,
    mode: program.mode,
    stampsRequired: program.stampsRequired,
    stampCount: card.stampCount,
    pointsBalance: card.pointsBalance,
    rewardTitle: program.rewardTitle,
    status: card.status,
    expiresAt: card.expiresAt,
    unitNameSingular: program.unitNameSingular,
    unitNamePlural: program.unitNamePlural,
  });

  if (card.googleObjectId !== objectId) {
    await db
      .update(loyaltyCards)
      .set({ googleObjectId: objectId, updatedAt: new Date() })
      .where(eq(loyaltyCards.id, cardId));
  }
  return objectId;
}
