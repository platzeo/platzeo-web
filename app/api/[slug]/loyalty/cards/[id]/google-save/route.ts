import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { buildSaveUrl } from "@/lib/loyalty/google-pass";
import { syncGoogleWallet } from "@/lib/loyalty/issuance";
import { isGoogleWalletConfigured } from "@/lib/loyalty/wallet-config";
import { GOOGLE_SAVE_PARAM, googleSaveButtonUrl, spendGoogleSaveToken } from "@/lib/loyalty/google-save-token";
import {
  googleSaveConfirmPage,
  loadWalletCard,
  walletFailedPage,
  walletLinkOfOldSlug,
  walletRefusal,
} from "@/lib/loyalty/wallet-page";

/**
 * GET /api/[slug]/loyalty/cards/[id]/google-save
 *
 * With a valid, unused token (`?go=…`, lib/loyalty/google-save-token.ts),
 * which only the button on a page rendered for the guest carries: sends the
 * card to Google Wallet and redirects to Google's "save to wallet" page.
 * Without one (the link in the card mail, opened by the guest or by a mail
 * scanner, or a button tapped twice): a page with that button, and nothing
 * goes to Google (MF-01, S3CI-01).
 *
 * Without Google credentials on this server, for a card that does not exist
 * and for one that is blocked or past its date, the answer is a page that
 * says so (lib/loyalty/wallet-page.ts). The card is looked at first, so an
 * unknown card is "not found" whether or not Google Wallet is set up.
 */
export async function GET(
  req: Request,
  { params }: { params: Promise<{ slug: string; id: string }> },
) {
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
    const refusal = walletRefusal({
      wallet: "Google Wallet",
      configured: isGoogleWalletConfigured(),
      slug,
      lang,
      themeMode,
      row: loaded.row,
    });
    if (refusal || !loaded.row) return refusal as Response;

    const { card, program } = loaded.row;
    cardId = card.id;

    const token = new URL(req.url).searchParams.get(GOOGLE_SAVE_PARAM);
    if (!(await spendGoogleSaveToken(card.id, token))) {
      return googleSaveConfirmPage({
        lang,
        slug,
        cardId: card.id,
        buttonUrl: googleSaveButtonUrl(slug, card.id, { relative: true }),
        themeMode,
      });
    }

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
      return walletFailedPage("Google Wallet", lang, slug, cardId, themeMode);
    }

    const url = await buildSaveUrl(fresh.googleObjectId, freshProgram.googleClassId);
    return Response.redirect(url, 302);
  } catch (err) {
    console.error("[google-save] failed:", err);
    return walletFailedPage("Google Wallet", lang, slug, cardId, themeMode);
  }
}
