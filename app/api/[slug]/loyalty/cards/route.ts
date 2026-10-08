import { db } from "@/lib/db";
import { restaurants, loyaltyPrograms } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { loyaltyBlockedResponse } from "@/lib/billing/gate";
import { clientIp } from "@/lib/security";
import { issueCard } from "@/lib/loyalty/issuance";
import { sendLoyaltyCardIssuedEmail } from "@/lib/email";
import { appleWalletUrl, cardPageUrl, googleWalletUrl } from "@/lib/restaurant-url";
import { z } from "zod";

const bodySchema = z.object({
  email: z.string().email(),
  firstName: z.string().min(1).max(100),
  lastName: z.string().min(1).max(100),
  phone: z.string().max(50).optional(),
  // YYYY-MM-DD. Only validated (and required when the program says so);
  // guests has no birthday column yet, so it is not persisted.
  birthday: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  // Rate-limit: 5 requests/hour per client address per restaurant. The
  // address comes from clientIp (trusted proxy rule), not from the first
  // X-Forwarded-For value, which the caller chooses.
  const ip = clientIp(req);
  const rl = await rateLimitDb(`loyalty_issue:${slug}:${ip}`, 5, 60 * 60 * 1000);
  if (!rl.ok) {
    return Response.json(
      { error: "Too many requests" },
      { status: 429, headers: { "Retry-After": String(rl.retryAfter) } },
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    return Response.json({ error: "Invalid payload" }, { status: 400 });
  }

  const [restaurant] = await db
    .select({ id: restaurants.id, name: restaurants.name, slug: restaurants.slug })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  if (!restaurant) return Response.json({ error: "Restaurant not found" }, { status: 404 });

  const [program] = await db
    .select({
      active: loyaltyPrograms.active,
      rewardTitle: loyaltyPrograms.rewardTitle,
      signupPublic: loyaltyPrograms.signupPublic,
      signupRequirePhone: loyaltyPrograms.signupRequirePhone,
      signupRequireBirthday: loyaltyPrograms.signupRequireBirthday,
    })
    .from(loyaltyPrograms)
    .where(eq(loyaltyPrograms.restaurantId, restaurant.id))
    .limit(1);
  if (!program?.active) {
    return Response.json({ error: "Loyalty program not available" }, { status: 404 });
  }
  if (!program.signupPublic) {
    return Response.json(
      { error: "Die öffentliche Anmeldung ist deaktiviert - Karten werden vom Personal ausgegeben." },
      { status: 403 },
    );
  }
  if (program.signupRequirePhone && !parsed.data.phone?.trim()) {
    return Response.json({ error: "Telefonnummer ist erforderlich" }, { status: 400 });
  }
  if (program.signupRequireBirthday && !parsed.data.birthday) {
    return Response.json({ error: "Geburtstag ist erforderlich" }, { status: 400 });
  }

  // No new cards while the loyalty add-on is not booked (decision B13). The
  // billing module decides; its own answer names the add-on and is meant for
  // staff, so a guest gets the same answer as for a restaurant without a
  // programme and never learns anything about the restaurant's subscription.
  if (await loyaltyBlockedResponse(restaurant.id, "write")) {
    return Response.json({ error: "Loyalty program not available" }, { status: 404 });
  }

  try {
    const card = await issueCard({
      restaurantId: restaurant.id,
      email: parsed.data.email,
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      phone: parsed.data.phone,
      consent: true, // guest submitted the form themselves
      by: "guest", // records loyalty.card.signup when the card is new
    });

    // The card exists at this point; a mail failure must not turn into a 500
    // (the guest would retry and hit the rate limit). Report it instead.
    let emailSent = false;
    try {
      await sendLoyaltyCardIssuedEmail({
        email: parsed.data.email,
        firstName: parsed.data.firstName,
        restaurantName: restaurant.name,
        cardNumber: card.cardNumber,
        cardUrl: cardPageUrl(slug, card.cardId),
        appleWalletUrl: appleWalletUrl(slug, card.cardId),
        googleWalletUrl: googleWalletUrl(slug, card.cardId),
        rewardTitle: program.rewardTitle,
      });
      emailSent = true;
    } catch (err) {
      console.error("[loyalty] Public issue email failed:", err);
    }

    return Response.json({ ok: true, emailSent });
  } catch (err) {
    console.error("[loyalty] Public issue failed:", err);
    return Response.json({ error: "Could not issue card" }, { status: 500 });
  }
}
