import { db } from "@/lib/db";
import { loyaltyPrograms, restaurants } from "@/lib/db/schema";
import { eq } from "drizzle-orm";

export async function GET(_req: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;

  const [row] = await db
    .select({
      program: loyaltyPrograms,
      restaurantName: restaurants.name,
      restaurantLogo: restaurants.logoUrl,
      restaurantPrimaryColor: restaurants.primaryColor,
    })
    .from(restaurants)
    .leftJoin(loyaltyPrograms, eq(loyaltyPrograms.restaurantId, restaurants.id))
    .where(eq(restaurants.slug, slug))
    .limit(1);

  if (!row?.program || !row.program.active) {
    return Response.json({ active: false }, { status: 404 });
  }

  return Response.json({
    active: true,
    mode: row.program.mode,
    stampsRequired: row.program.stampsRequired,
    rewardTitle: row.program.rewardTitle,
    rewardDescription: row.program.rewardDescription,
    terms: row.program.terms,
    primaryColor: row.program.primaryColor ?? row.restaurantPrimaryColor,
    logoUrl: row.program.logoUrl ?? row.restaurantLogo,
    restaurantName: row.restaurantName,
    unitNameSingular: row.program.unitNameSingular,
    unitNamePlural: row.program.unitNamePlural,
    // Signup rules - mirrored by the public form and enforced by POST /cards
    signupPublic: row.program.signupPublic,
    signupRequirePhone: row.program.signupRequirePhone,
    signupRequireBirthday: row.program.signupRequireBirthday,
    signupConsentText: row.program.signupConsentText,
  });
}
