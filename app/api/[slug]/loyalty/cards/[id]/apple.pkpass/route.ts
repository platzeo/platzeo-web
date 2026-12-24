import { generateApplePass } from "@/lib/loyalty/apple-pass";
import { isAppleWalletConfigured } from "@/lib/loyalty/wallet-config";
import { loadWalletCard, walletFailedPage, walletLinkOfOldSlug, walletRefusal } from "@/lib/loyalty/wallet-page";
import { restaurantOrigin } from "@/lib/restaurant-url";

/**
 * GET /api/[slug]/loyalty/cards/[id]/apple.pkpass
 *
 * The card as a pass for Apple Wallet. Without Apple credentials on this
 * server, for a card that does not exist and for one that is blocked or past
 * its date, the answer is a page that says so (lib/loyalty/wallet-page.ts)
 * instead of an error or a broken download.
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
      const moved = await walletLinkOfOldSlug(slug, id, "apple");
      if (moved) return moved;
    }
    lang = loaded.lang;
    themeMode = loaded.themeMode;
    const refusal = await walletRefusal({
      wallet: "Apple Wallet",
      configured: isAppleWalletConfigured(),
      slug,
      lang,
      themeMode,
      row: loaded.row,
    });
    if (refusal || !loaded.row) return refusal as Response;

    const { card, program, restaurant, guest } = loaded.row;
    cardId = card.id;

    const buffer = await generateApplePass({
      card: {
        id: card.id,
        cardNumber: card.cardNumber,
        qrToken: card.qrToken,
        stampCount: card.stampCount,
        pointsBalance: card.pointsBalance,
        redeemedCount: card.redeemedCount,
        appleSerialNumber: card.appleSerialNumber ?? card.id,
        expiresAt: card.expiresAt,
      },
      program: {
        mode: program.mode,
        stampsRequired: program.stampsRequired,
        rewardTitle: program.rewardTitle,
        rewardDescription: program.rewardDescription,
        terms: program.terms,
        primaryColor: program.primaryColor,
        slug: program.slug,
        unitNameSingular: program.unitNameSingular,
        unitNamePlural: program.unitNamePlural,
      },
      restaurant: {
        name: restaurant.name,
        phone: restaurant.phone ?? "",
        address: restaurant.address ?? "",
        primaryColor: restaurant.primaryColor ?? "#14422b",
      },
      guest: { firstName: guest.firstName, lastName: guest.lastName },
      webServiceBaseUrl: restaurantOrigin(slug),
      authenticationToken: card.qrToken, // reuse for phase 2; can be rotated later
    });

    return new Response(new Uint8Array(buffer), {
      status: 200,
      headers: {
        "Content-Type": "application/vnd.apple.pkpass",
        "Content-Disposition": `attachment; filename="${card.cardNumber}.pkpass"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    console.error("[apple.pkpass] failed:", err);
    return walletFailedPage("Apple Wallet", lang, slug, cardId, themeMode);
  }
}
