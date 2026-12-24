import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { buildSaveUrl } from "@/lib/loyalty/google-pass";
import { syncGoogleWallet } from "@/lib/loyalty/issuance";
import { isGoogleWalletConfigured } from "@/lib/loyalty/wallet-config";
import { googleSaveEndpoint, issueGoogleSaveToken, spendGoogleSaveToken } from "@/lib/loyalty/google-save-token";
import { getLoyaltyStrings } from "@/lib/loyalty/guest-i18n";
import {
  googleSaveConfirmPage,
  loadWalletCard,
  walletFailedPage,
  walletLinkOfOldSlug,
  walletRefusal,
} from "@/lib/loyalty/wallet-page";

type Params = { params: Promise<{ slug: string; id: string }> };

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * GET /api/[slug]/loyalty/cards/[id]/google-save
 *
 * The address of the card mail's Google Wallet button. It never sends
 * anything to Google, whoever opens it (the guest, or a mail scanner that
 * also follows the links of the page it lands on): it answers a page with
 * the "Zu Google Wallet hinzufügen" button, whose script posts a fresh token
 * to this route (MF-01, S3CI-01, S3CJ-01).
 *
 * Without Google credentials on this server, for a card that does not exist
 * and for one that is blocked or past its date, the answer is a page that
 * says so (lib/loyalty/wallet-page.ts). The card is looked at first, so an
 * unknown card is "not found" whether or not Google Wallet is set up.
 */
export async function GET(_req: Request, { params }: Params) {
  const { slug, id } = await params;
  let lang = "de";
  let cardId: string | undefined;
  let themeMode: string | null = null;
  try {
    const loaded = await loadWalletCard(slug, id);
    // A button of a mail sent before the restaurant's address changed.
    if (!loaded.row) {
      const moved = await walletLinkOfOldSlug(slug, id, "google");
      if (moved) return moved;
    }
    lang = loaded.lang;
    themeMode = loaded.themeMode;
    const refusal = await walletRefusal({
      wallet: "Google Wallet",
      configured: isGoogleWalletConfigured(),
      slug,
      lang,
      themeMode,
      row: loaded.row,
    });
    if (refusal || !loaded.row) return refusal as Response;
    cardId = loaded.row.card.id;

    return await googleSaveConfirmPage({
      lang,
      slug,
      cardId,
      endpoint: googleSaveEndpoint(slug, cardId),
      token: issueGoogleSaveToken(cardId) ?? "",
      themeMode,
    });
  } catch (err) {
    console.error("[google-save] failed:", err);
    return walletFailedPage("Google Wallet", lang, slug, cardId, themeMode);
  }
}

/**
 * POST /api/[slug]/loyalty/cards/[id]/google-save  `{ "token": "…" }`
 *
 * The tap on the button (that page, or a card page). With a valid, unused
 * token of this card: sends the card to Google Wallet and answers
 * `{ url }`, Google's save address, which the button's script opens. With a
 * used or expired token: 409 and a fresh `token`, so the next tap works.
 * When the card cannot go to Google at all (unknown, blocked, no
 * credentials): `{ page }`, the GET address, whose page says why. When the
 * send fails: 502, a sentence in `error` and a fresh `token`, because the
 * failed send used up the one posted and the sentence invites another tap
 * (S3CK-02).
 */
export async function POST(req: Request, { params }: Params) {
  const { slug, id } = await params;
  let lang = "de";
  // Set once the posted token is spent: a failed send answers a fresh one.
  let spentFor: string | null = null;
  try {
    const loaded = await loadWalletCard(slug, id);
    lang = loaded.lang;
    const refusal = await walletRefusal({
      wallet: "Google Wallet",
      configured: isGoogleWalletConfigured(),
      slug,
      lang,
      themeMode: loaded.themeMode,
      row: loaded.row,
    });
    if (refusal || !loaded.row) {
      return Response.json(
        { page: googleSaveEndpoint(slug, id) },
        { status: refusal?.status ?? 404, headers: NO_STORE },
      );
    }

    const { card, program } = loaded.row;
    let token: unknown = null;
    try {
      token = ((await req.json()) as { token?: unknown } | null)?.token;
    } catch {
      token = null;
    }
    if (typeof token !== "string" || !(await spendGoogleSaveToken(card.id, token))) {
      return Response.json(
        { error: getLoyaltyStrings(lang).walletGoogleTapAgain, token: issueGoogleSaveToken(card.id) },
        { status: 409, headers: NO_STORE },
      );
    }
    spentFor = card.id;

    await syncGoogleWallet(card.id);

    const [fresh] = await db
      .select({ googleObjectId: loyaltyCards.googleObjectId })
      .from(loyaltyCards)
      .where(eq(loyaltyCards.id, card.id))
      .limit(1);
    const [freshProgram] = await db
      .select({ googleClassId: loyaltyPrograms.googleClassId })
      .from(loyaltyPrograms)
      .where(eq(loyaltyPrograms.id, program.id))
      .limit(1);

    if (!fresh?.googleObjectId || !freshProgram?.googleClassId) {
      return sendFailed(lang, spentFor);
    }

    const url = await buildSaveUrl(fresh.googleObjectId, freshProgram.googleClassId);
    return Response.json({ url }, { headers: NO_STORE });
  } catch (err) {
    console.error("[google-save] failed:", err);
    return sendFailed(lang, spentFor);
  }
}

/**
 * 502 with a sentence. When the post's token was used up before the send
 * failed, the answer carries a fresh one, so the guest's next tap tries
 * again instead of being told the button had expired.
 */
function sendFailed(lang: string, cardId: string | null): Response {
  const t = getLoyaltyStrings(lang);
  const token = cardId ? issueGoogleSaveToken(cardId) : null;
  return Response.json(
    { error: `${t.walletFailedTitle("Google Wallet")}. ${t.walletFailedBody}`, ...(token ? { token } : {}) },
    { status: 502, headers: NO_STORE },
  );
}
