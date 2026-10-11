import { db } from "@/lib/db";
import { restaurants, loyaltyPrograms } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { hasNulByte } from "@/lib/api-errors";
import { rateLimitDb } from "@/lib/api-rate-limit";
import { clientIp } from "@/lib/security";
import { loyaltyAccessFor } from "@/lib/loyalty/access";
import { sendCardMail } from "@/lib/loyalty/card-mail";
import { getLoyaltyStrings, resolveGuestLang } from "@/lib/loyalty/guest-i18n";
import { issueCard } from "@/lib/loyalty/issuance";
import { loyaltyConsentText } from "@/lib/consent-text";
import { z } from "zod";

const bodySchema = z.object({
  email: z.string().trim().email().max(255),
  firstName: z.string().trim().min(1).max(100),
  lastName: z.string().trim().min(1).max(100),
  phone: z.string().trim().max(50).optional(),
  // The form's checkbox. The guest agrees to their data being stored.
  consent: z.literal(true),
  // Sent by older copies of the form. Not asked for any more and never
  // stored: there is nothing yet that would use a birthday.
  birthday: z.string().max(20).optional(),
});

/**
 * POST /api/[slug]/loyalty/cards
 *
 * The public sign-up for a loyalty card. Every refusal is a sentence in the
 * restaurant's booking language that the form can show as it is.
 */
export async function POST(req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  const [restaurant] = await db
    .select({ id: restaurants.id, bookingLanguage: restaurants.bookingLanguage, status: restaurants.status })
    .from(restaurants)
    .where(eq(restaurants.slug, slug))
    .limit(1);
  const t = getLoyaltyStrings(resolveGuestLang(restaurant?.bookingLanguage));
  const refuse = (status: number, error: string, extra: Record<string, unknown> = {}, headers?: HeadersInit) =>
    Response.json({ error, ...extra }, { status, headers });

  if (!restaurant) return refuse(404, t.errUnavailable, { code: "NOT_AVAILABLE" });
  // An archived restaurant and one the platform has locked are closed for
  // guests: no new cards, and the same answer as for a programme that is off.
  if (restaurant.status === "archived" || restaurant.status === "suspended") {
    return refuse(404, t.errUnavailable, { code: "NOT_AVAILABLE" });
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return refuse(400, t.errUnreadable, { code: "INVALID_JSON" });
  }
  // Postgres stores no NUL character in text and answers one with an error,
  // which reached the guest as a 500 after the sign-up limit had counted it.
  if (hasNulByte(body)) return refuse(400, t.errUnreadable, { code: "INVALID_JSON" });
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) {
    const errors: Record<string, string> = {};
    const text: Record<string, string> = {
      firstName: t.errFirstName,
      lastName: t.errLastName,
      email: t.errEmail,
      phone: t.errPhoneLength,
      consent: t.errConsent,
    };
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? "");
      if (text[field] && !errors[field]) errors[field] = text[field];
    }
    const first = Object.values(errors)[0] ?? t.errUnreadable;
    return refuse(400, first, { code: "VALIDATION_FAILED", errors });
  }

  const [program] = await db
    .select({
      active: loyaltyPrograms.active,
      signupPublic: loyaltyPrograms.signupPublic,
      signupRequirePhone: loyaltyPrograms.signupRequirePhone,
      signupConsentText: loyaltyPrograms.signupConsentText,
    })
    .from(loyaltyPrograms)
    .where(eq(loyaltyPrograms.restaurantId, restaurant.id))
    .limit(1);
  if (!program?.active) return refuse(404, t.errUnavailable, { code: "NOT_AVAILABLE" });
  if (!program.signupPublic) return refuse(403, t.errStaffOnly, { code: "STAFF_ONLY" });
  if (program.signupRequirePhone && !parsed.data.phone) {
    return refuse(400, t.errPhoneRequired, { code: "VALIDATION_FAILED", errors: { phone: t.errPhoneRequired } });
  }

  // No new cards while the loyalty add-on is not booked (decision B13). A
  // guest gets the same answer as for a programme that is switched off and
  // learns nothing about the restaurant's subscription.
  if ((await loyaltyAccessFor(restaurant.id)) !== "full") {
    return refuse(404, t.errUnavailable, { code: "NOT_AVAILABLE" });
  }

  // 5 cards an hour per client address and restaurant. Counted here, after
  // the form has been checked: a guest who mistypes their address five times
  // must not be locked out for an hour. The address comes from clientIp (the
  // trusted proxy rule), not from the first X-Forwarded-For value, which the
  // caller chooses.
  const ip = clientIp(req);
  const rl = await rateLimitDb(`loyalty_issue:${slug}:${ip}`, 5, 60 * 60 * 1000);
  if (!rl.ok) {
    return refuse(429, t.errRateLimited, { code: "RATE_LIMITED" }, { "Retry-After": String(rl.retryAfter) });
  }

  try {
    const card = await issueCard({
      restaurantId: restaurant.id,
      email: parsed.data.email,
      firstName: parsed.data.firstName,
      lastName: parsed.data.lastName,
      phone: parsed.data.phone,
      consent: true, // the guest ticked the box themselves
      // The sentence next to the box, in the page's language (the restaurant's).
      consentText: loyaltyConsentText(program.signupConsentText, resolveGuestLang(restaurant.bookingLanguage)),
      by: "guest", // records loyalty.card.signup when the card is new
    });

    // The card exists at this point; a mail failure must not turn into a 500
    // (the guest would retry and hit the rate limit). Report it instead. The
    // answer is the same whether the card is new or the address had one
    // already, so the form does not tell who has a card.
    const mail = await sendCardMail(card.cardId, { selfSignup: card.created });
    return Response.json({ ok: true, emailSent: mail.sent });
  } catch (err) {
    console.error("[loyalty] Public issue failed:", err);
    return refuse(500, t.errGeneric, { code: "INTERNAL_ERROR" });
  }
}
