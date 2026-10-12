import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms } from "@/lib/db/schema";
import { eq } from "drizzle-orm";
import { buildSaveUrl } from "@/lib/loyalty/google-pass";
import { syncGoogleWallet } from "@/lib/loyalty/issuance";
import { isGoogleWalletConfigured } from "@/lib/loyalty/wallet-config";
import { loadWalletCard, walletFailedPage, walletLinkOfOldSlug, walletRefusal } from "@/lib/loyalty/wallet-page";

/**
 * GET /api/[slug]/loyalty/cards/[id]/google-save
 *
 * Redirects to Google's "save to wallet" page for this card. Without Google
 * credentials on this server, for a card that does not exist and for one
 * that is blocked or past its date, the answer is a page that says so
 * (lib/loyalty/wallet-page.ts). The card is looked at first, so an unknown
 * card is "not found" whether or not Google Wallet is set up.
 */
export async function GET(
  _req: Request,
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
