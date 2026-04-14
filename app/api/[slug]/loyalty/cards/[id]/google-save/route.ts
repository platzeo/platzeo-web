import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { buildSaveUrl, isGoogleWalletConfigured } from "@/lib/loyalty/google-pass";
import { syncGoogleWallet } from "@/lib/loyalty/issuance";
import { errorHtmlResponse } from "@/lib/error-page";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  try {
    return await handle(params);
  } catch (err) {
    console.error("[google-save] failed:", err);
    return errorHtmlResponse({
      title: "Google Wallet Pass konnte nicht erstellt werden",
      message:
        "Der Pass f\u00fcr Google Wallet konnte gerade nicht erstellt werden. Bitte versuchen Sie es sp\u00e4ter erneut.",
      detail:
        process.env.NODE_ENV !== "production" && err instanceof Error ? err.message : undefined,
    });
  }
}

async function handle(
  params: Promise<{ slug: string; id: string }>,
): Promise<Response> {
  const { slug, id } = await params;

  if (!isGoogleWalletConfigured()) {
    return errorHtmlResponse({
      status: 503,
      title: "Google Wallet nicht verf\u00fcgbar",
      message: "Google Wallet ist f\u00fcr diese Installation nicht konfiguriert.",
    });
  }

  const [row] = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .where(and(eq(loyaltyCards.id, id), eq(restaurants.slug, slug)))
    .limit(1);
  if (!row) {
    return errorHtmlResponse({
      status: 404,
      title: "Karte nicht gefunden",
      message: "Diese Treuekarte existiert nicht oder geh\u00f6rt nicht zu diesem Restaurant.",
    });
  }
  if (row.card.status !== "active") {
    return errorHtmlResponse({
      status: 403,
      title: "Karte inaktiv",
      message: "Diese Treuekarte ist nicht mehr aktiv und kann nicht mehr zu Google Wallet hinzugef\u00fcgt werden.",
    });
  }

  await syncGoogleWallet(row.card.id);

  const [fresh] = await db
    .select({ googleObjectId: loyaltyCards.googleObjectId })
    .from(loyaltyCards)
    .where(eq(loyaltyCards.id, id))
    .limit(1);

  const [program] = await db
    .select({ googleClassId: loyaltyPrograms.googleClassId })
    .from(loyaltyPrograms)
    .where(eq(loyaltyPrograms.id, row.program.id))
    .limit(1);

  if (!fresh?.googleObjectId || !program?.googleClassId) {
    return errorHtmlResponse({
      title: "Google Wallet Synchronisation unvollst\u00e4ndig",
      message:
        "Die Karte konnte nicht vollst\u00e4ndig mit Google Wallet synchronisiert werden. Bitte versuchen Sie es sp\u00e4ter erneut.",
    });
  }

  const url = await buildSaveUrl(fresh.googleObjectId, program.googleClassId);
  return Response.redirect(url, 302);
}
