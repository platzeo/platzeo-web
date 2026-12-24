import { db } from "@/lib/db";
import { loyaltyPrograms } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { ensureLoyaltyProgram, readLoyaltyProgram } from "@/lib/loyalty/issuance";
import { recordEvent, diff, touched } from "@/lib/events";
import { loyaltyAccessFor } from "@/lib/loyalty/access";
import { unreadableBodyResponse, validationResponse } from "@/lib/loyalty/messages";
import { walletAvailability } from "@/lib/loyalty/wallet-config";
import { guestOrigin } from "@/lib/custom-domain/active";
import { restaurants } from "@/lib/db/schema";
import { z } from "zod";

type ProgramRow = Awaited<ReturnType<typeof ensureLoyaltyProgram>>;

/**
 * The programme plus what the admin has to know around it: whether the
 * add-on allows changes (decision B13), whether this server can produce
 * wallet passes, and the address of the public sign-up page.
 */
async function withMeta(program: ProgramRow, restaurantId: string) {
  const [restaurant] = await db
    .select({ slug: restaurants.slug })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  // The Google class ids are of no use to a browser.
  const { googleClassId: _googleClassId, googleClassPublishedAt: _published, ...fields } = program;
  void _googleClassId;
  void _published;
  return {
    ...fields,
    meta: {
      access: await loyaltyAccessFor(restaurantId),
      wallet: walletAvailability(),
      signupUrl: restaurant ? `${await guestOrigin(restaurant.slug)}/loyalty` : "",
    },
  };
}

// Texts, colours and images: the audit entry says that they changed, not how.
const TOUCHED_FIELDS = new Set([
  "rewardDescription",
  "terms",
  "primaryColor",
  "logoUrl",
  "heroUrl",
  "signupConsentText",
  "signupWelcomeMessage",
  "cardHeroMessage",
  "passTextColor",
  "passExtraInfo",
]);

export async function GET() {
  const ctx = await authorize("loyalty.read");
  if (ctx instanceof Response) return ctx;

  // A read never creates the programme row (it used to, also for read-only
  // platform support, and two parallel reads answered 500).
  const program = await readLoyaltyProgram(ctx.restaurantId);
  return Response.json(await withMeta(program, ctx.restaurantId));
}

const hexColor = z.string().regex(/^#[0-9a-fA-F]{6}$/);
// Shown on guest pages: an address of this app ("/uploads/…") or an https address.
const imageUrl = z
  .string()
  .max(1000)
  .refine((v) => /^https:\/\/\S+$/i.test(v) || /^\/(?!\/)\S*$/.test(v));

const LABELS: Record<string, string> = {
  active: "Aktiv",
  mode: "Belohnungsart",
  stampsRequired: "Stempel bis zur Belohnung",
  pointsPerVisit: "Punkte pro Besuch",
  rewardTitle: "Titel der Belohnung",
  rewardDescription: "Beschreibung",
  terms: "Bedingungen",
  expiryMonths: "Gültigkeit in Monaten",
  primaryColor: "Farbe der Karte",
  logoUrl: "Adresse des Logos",
  heroUrl: "Adresse des Titelbilds",
  earnMode: "Art der Gutschrift",
  earnCooldownMinutes: "Pause zwischen Gutschriften",
  minSpendCents: "Mindestumsatz",
  pointsPerEuro: "Punkte pro Euro Umsatz",
  maxEarnPerDay: "Gutschriften pro Tag",
  welcomeBonus: "Willkommensbonus",
  birthdayBonus: "Geburtstagsbonus",
  rewardPointsCost: "Kosten der Belohnung in Punkten",
  signupConsentText: "Text zur Einwilligung",
  signupWelcomeMessage: "Willkommenstext",
  inactivityMonths: "Ablauf ohne Nutzung",
  remindBeforeExpiryDays: "Erinnerung vor Ablauf",
  cardHeroMessage: "Zeile auf der Karte",
  passTextColor: "Textfarbe im Wallet-Pass",
  passExtraInfo: "Text auf der Rückseite des Passes",
  unitNameSingular: "Einzahl",
  unitNamePlural: "Mehrzahl",
};

/** Sentences for the fields whose rule a number range does not explain. */
const OVERRIDES: Record<string, string> = {
  primaryColor: "Farbe der Karte: Bitte eine Farbe wie #14422b eingeben.",
  passTextColor: "Textfarbe im Wallet-Pass: Bitte eine Farbe wie #ffffff eingeben.",
  pointsPerEuro:
    "Punkte pro Euro Umsatz: Bitte eine Zahl wie 1 oder 1.5 eingeben (höchstens zwei Nachkommastellen).",
  logoUrl: "Adresse des Logos: Bitte eine Adresse eingeben, die mit https:// beginnt.",
  heroUrl: "Adresse des Titelbilds: Bitte eine Adresse eingeben, die mit https:// beginnt.",
};

const updateSchema = z.object({
  active: z.boolean().optional(),
  mode: z.enum(["stamp", "points"]).optional(),
  stampsRequired: z.number().int().min(1).max(100).optional(),
  pointsPerVisit: z.number().int().min(0).max(10000).optional(),
  rewardTitle: z.string().max(200).optional(),
  rewardDescription: z.string().max(2000).nullable().optional(),
  terms: z.string().max(5000).nullable().optional(),
  expiryMonths: z.number().int().min(0).max(240).nullable().optional(),
  primaryColor: hexColor.nullable().optional(),
  logoUrl: imageUrl.nullable().optional(),
  heroUrl: imageUrl.nullable().optional(),

  // Earning
  earnMode: z.enum(["manual", "auto_on_reservation", "auto_on_completed"]).optional(),
  earnCooldownMinutes: z.number().int().min(0).max(24 * 60).optional(),
  minSpendCents: z.number().int().min(0).max(1_000_000).optional(),
  pointsPerEuro: z.string().regex(/^\d{1,3}(\.\d{1,2})?$/).nullable().optional(),
  maxEarnPerDay: z.number().int().min(1).max(50).optional(),
  welcomeBonus: z.number().int().min(0).max(1000).optional(),
  birthdayBonus: z.number().int().min(0).max(1000).optional(),

  // Redemption
  rewardAutoRedeem: z.boolean().optional(),
  rewardResetsProgress: z.boolean().optional(),
  rewardPointsCost: z.number().int().min(0).max(1_000_000).optional(),

  // Signup
  signupPublic: z.boolean().optional(),
  signupRequirePhone: z.boolean().optional(),
  signupRequireBirthday: z.boolean().optional(),
  signupConsentText: z.string().max(2000).nullable().optional(),
  signupWelcomeMessage: z.string().max(2000).nullable().optional(),

  // Lifecycle & notifications
  inactivityMonths: z.number().int().min(0).max(240).nullable().optional(),
  remindBeforeExpiryDays: z.number().int().min(0).max(365).optional(),
  notifyOnReward: z.boolean().optional(),
  notifyOnEarn: z.boolean().optional(),

  // Card/Wallet presentation
  cardHeroMessage: z.string().max(120).nullable().optional(),
  passTextColor: hexColor.nullable().optional(),
  passBackPhone: z.boolean().optional(),
  passBackWebsite: z.boolean().optional(),
  passBackInstagram: z.boolean().optional(),
  passExtraInfo: z.string().max(2000).nullable().optional(),

  // Custom unit naming
  unitNameSingular: z.string().max(40).nullable().optional(),
  unitNamePlural: z.string().max(40).nullable().optional(),
});

export async function PUT(req: Request) {
  const ctx = await authorize("loyalty.manage");
  if (ctx instanceof Response) return ctx;
  const { restaurantId } = ctx;

  const body: unknown = await req.json().catch(() => undefined);
  if (body === undefined) return unreadableBodyResponse();
  const parsed = updateSchema.safeParse(body);
  if (!parsed.success) return validationResponse(parsed.error.issues, LABELS, OVERRIDES);

  const program = await ensureLoyaltyProgram(restaurantId);

  // Rules across fields, checked on what the programme will be afterwards.
  const next = { ...program, ...parsed.data };
  if (next.mode === "stamp" && next.welcomeBonus >= next.stampsRequired) {
    const message = `Der Willkommensbonus (${next.welcomeBonus}) muss kleiner sein als die Stempel bis zur Belohnung (${next.stampsRequired}).`;
    return Response.json(
      { error: message, code: "VALIDATION_FAILED", errors: { welcomeBonus: message } },
      { status: 400 },
    );
  }

  const [updated] = await db
    .update(loyaltyPrograms)
    .set({ ...parsed.data, updatedAt: new Date() })
    .where(and(eq(loyaltyPrograms.id, program.id), eq(loyaltyPrograms.restaurantId, restaurantId)))
    .returning();

  if (updated) {
    const fields = Object.keys(parsed.data);
    await recordEvent(ctx, {
      action: "loyalty.program.updated",
      entity: { type: "loyalty_program", id: updated.id },
      changes: [
        ...diff(program, updated, fields.filter((f) => !TOUCHED_FIELDS.has(f))),
        ...touched(program, updated, fields.filter((f) => TOUCHED_FIELDS.has(f))),
      ],
    });
  }

  return Response.json(await withMeta(updated ?? program, restaurantId));
}
