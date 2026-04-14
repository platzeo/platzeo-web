import { db } from "@/lib/db";
import { loyaltyCards, loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { and, eq } from "drizzle-orm";
import { buildSaveUrl, isGoogleWalletConfigured } from "@/lib/loyalty/google-pass";
import { syncGoogleWallet } from "@/lib/loyalty/issuance";

export async function GET(
  _req: Request,
  { params }: { params: Promise<{ slug: string; id: string }> }
) {
  const { slug, id } = await params;

  if (!isGoogleWalletConfigured()) {
    return new Response("Google Wallet not configured", { status: 503 });
  }

  const [row] = await db
    .select({ card: loyaltyCards, program: loyaltyPrograms })
    .from(loyaltyCards)
    .innerJoin(loyaltyPrograms, eq(loyaltyCards.programId, loyaltyPrograms.id))
    .innerJoin(restaurants, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .where(and(eq(loyaltyCards.id, id), eq(restaurants.slug, slug)))
    .limit(1);
  if (!row) return new Response("Not found", { status: 404 });
  if (row.card.status !== "active") return new Response("Card inactive", { status: 403 });

  // Ensure both class + object exist (idempotent)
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
    return new Response("Google Wallet sync incomplete", { status: 500 });
  }

  const url = await buildSaveUrl(fresh.googleObjectId, program.googleClassId);
  return Response.redirect(url, 302);
}
