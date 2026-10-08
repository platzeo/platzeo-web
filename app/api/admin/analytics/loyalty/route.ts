import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  loyaltyPrograms,
  loyaltyCards,
  loyaltyTransactions,
  loyaltyRewards,
  guests,
} from "@/lib/db/schema";
import { eq, and, gte, lt, sql, desc } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";
import { requestedAnalyticsRange, restaurantDaySql } from "@/lib/analytics/range";
import { apiError } from "@/lib/api-errors";
import { effectiveStatusSql } from "@/lib/loyalty/card-list";

export async function GET(request: NextRequest) {
  const ctx = await authorize("analytics.read");
  if (ctx instanceof Response) return ctx;
  const restaurantId = ctx.restaurantId;

  // Transactions and cards are stored as instants. The range is cut at the
  // restaurant's midnight (start of `from` up to, not including, the midnight
  // after `to`) and the daily series is grouped by the restaurant's day.
  const range = requestedAnalyticsRange(
    request.nextUrl.searchParams.get("from"),
    request.nextUrl.searchParams.get("to"),
  );
  if ("error" in range) return apiError(range.error);
  const { from, to, start: fromDate, end: toExclusive, days } = range;
  const transactionDay = restaurantDaySql(loyaltyTransactions.createdAt);
  // The status the card list shows: nothing flips the stored status when a
  // card's date passes, so a card past its date counts as expired here too.
  const cardStatus = effectiveStatusSql(new Date());

  // Who holds which card is guest data: names need `guests.read`, and the
  // e-mail address needs what the card list asks for it (`loyalty.export`).
  // Everybody else gets the figures and no list of card holders.
  const showGuests = ctx.can("guests.read");
  const showContact = showGuests && ctx.can("loyalty.export");

  const [program] = await db
    .select()
    .from(loyaltyPrograms)
    .where(eq(loyaltyPrograms.restaurantId, restaurantId))
    .limit(1);

  if (!program) {
    return Response.json({
      hasProgram: false,
      range: { from, to },
    });
  }

  const txInRange = and(
    eq(loyaltyCards.programId, program.id),
    gte(loyaltyTransactions.createdAt, fromDate),
    lt(loyaltyTransactions.createdAt, toExclusive),
  );

  const [
    cardTotalsRow,
    newCardsRow,
    txTotalsRows,
    dailyRows,
    topGuestsRows,
    rewardRows,
    rewardCounts,
  ] = await Promise.all([
    // Total/active/blocked/expired card counts (lifetime)
    db
      .select({
        total: sql<number>`count(*)::int`,
        active: sql<number>`(count(*) filter (where ${cardStatus} = 'active'))::int`,
        blocked: sql<number>`(count(*) filter (where ${cardStatus} = 'blocked'))::int`,
        expired: sql<number>`(count(*) filter (where ${cardStatus} = 'expired'))::int`,
        totalPoints: sql<number>`coalesce(sum(${loyaltyCards.pointsBalance}), 0)::int`,
        totalStamps: sql<number>`coalesce(sum(${loyaltyCards.stampCount}), 0)::int`,
        totalRedeemed: sql<number>`coalesce(sum(${loyaltyCards.redeemedCount}), 0)::int`,
      })
      .from(loyaltyCards)
      .where(eq(loyaltyCards.programId, program.id)),

    // New cards in range
    db
      .select({
        count: sql<number>`count(*)::int`,
      })
      .from(loyaltyCards)
      .where(
        and(
          eq(loyaltyCards.programId, program.id),
          gte(loyaltyCards.issuedAt, fromDate),
          lt(loyaltyCards.issuedAt, toExclusive),
        ),
      ),

    // Transactions in range, broken down by type
    db
      .select({
        type: loyaltyTransactions.type,
        count: sql<number>`count(*)::int`,
        delta: sql<number>`coalesce(sum(${loyaltyTransactions.delta}), 0)::int`,
      })
      .from(loyaltyTransactions)
      .innerJoin(loyaltyCards, eq(loyaltyTransactions.cardId, loyaltyCards.id))
      .where(txInRange)
      .groupBy(loyaltyTransactions.type),

    // Daily transaction timeline (earn vs redeem)
    db
      .select({
        date: transactionDay,
        earn: sql<number>`count(*) filter (where ${loyaltyTransactions.type} = 'earn')::int`,
        redeem: sql<number>`count(*) filter (where ${loyaltyTransactions.type} = 'redeem')::int`,
        earnDelta: sql<number>`coalesce(sum(${loyaltyTransactions.delta}) filter (where ${loyaltyTransactions.type} = 'earn'), 0)::int`,
        redeemDelta: sql<number>`coalesce(sum(${loyaltyTransactions.delta}) filter (where ${loyaltyTransactions.type} = 'redeem'), 0)::int`,
      })
      .from(loyaltyTransactions)
      .innerJoin(loyaltyCards, eq(loyaltyTransactions.cardId, loyaltyCards.id))
      .where(txInRange)
      .groupBy(transactionDay)
      .orderBy(transactionDay),

    // Top 10 guests by current balance
    showGuests
      ? db
          .select({
            cardId: loyaltyCards.id,
            cardNumber: loyaltyCards.cardNumber,
            firstName: guests.firstName,
            lastName: guests.lastName,
            email: guests.email,
            points: loyaltyCards.pointsBalance,
            stamps: loyaltyCards.stampCount,
            redeemed: loyaltyCards.redeemedCount,
            lastUsedAt: loyaltyCards.lastUsedAt,
          })
          .from(loyaltyCards)
          .innerJoin(guests, eq(loyaltyCards.guestId, guests.id))
          .where(eq(loyaltyCards.programId, program.id))
          .orderBy(
            program.mode === "points"
              ? desc(loyaltyCards.pointsBalance)
              : desc(loyaltyCards.stampCount),
          )
          .limit(10)
      : Promise.resolve([]),

    // Rewards configured for this program
    db
      .select({
        id: loyaltyRewards.id,
        title: loyaltyRewards.title,
        kind: loyaltyRewards.kind,
        cost: loyaltyRewards.cost,
        active: loyaltyRewards.active,
        maxRedemptions: loyaltyRewards.maxRedemptions,
      })
      .from(loyaltyRewards)
      .where(eq(loyaltyRewards.programId, program.id))
      .orderBy(loyaltyRewards.sortOrder),

    // Redemption counts per reward (parsed from transaction note ~ reward title)
    db
      .select({
        title: sql<string>`coalesce(${loyaltyTransactions.note}, '(unbenannt)')`,
        count: sql<number>`count(*)::int`,
      })
      .from(loyaltyTransactions)
      .innerJoin(loyaltyCards, eq(loyaltyTransactions.cardId, loyaltyCards.id))
      .where(
        and(
          eq(loyaltyCards.programId, program.id),
          eq(loyaltyTransactions.type, "redeem"),
          gte(loyaltyTransactions.createdAt, fromDate),
          lt(loyaltyTransactions.createdAt, toExclusive),
        ),
      )
      .groupBy(sql`coalesce(${loyaltyTransactions.note}, '(unbenannt)')`)
      .orderBy(desc(sql`count(*)`))
      .limit(8),
  ]);

  const cardTotals = cardTotalsRow[0] ?? {
    total: 0,
    active: 0,
    blocked: 0,
    expired: 0,
    totalPoints: 0,
    totalStamps: 0,
    totalRedeemed: 0,
  };
  const newCards = newCardsRow[0]?.count ?? 0;

  const txByType: Record<string, { count: number; delta: number }> = {};
  for (const r of txTotalsRows) {
    txByType[r.type] = { count: r.count, delta: r.delta };
  }

  const dailyMap = new Map(dailyRows.map((d) => [d.date, d]));
  const filledDaily: Array<{
    date: string;
    earn: number;
    redeem: number;
    earnDelta: number;
    redeemDelta: number;
  }> = [];
  for (const key of days) {
    const row = dailyMap.get(key);
    filledDaily.push({
      date: key,
      earn: row?.earn ?? 0,
      redeem: row?.redeem ?? 0,
      earnDelta: row?.earnDelta ?? 0,
      redeemDelta: row?.redeemDelta ?? 0,
    });
  }

  return Response.json({
    hasProgram: true,
    range: { from, to },
    program: {
      id: program.id,
      slug: program.slug,
      active: program.active,
      mode: program.mode,
      stampsRequired: program.stampsRequired,
      pointsPerVisit: program.pointsPerVisit,
      rewardTitle: program.rewardTitle,
      unitNameSingular: program.unitNameSingular,
      unitNamePlural: program.unitNamePlural,
    },
    cards: {
      total: cardTotals.total,
      active: cardTotals.active,
      blocked: cardTotals.blocked,
      expired: cardTotals.expired,
      newInRange: newCards,
      totalPoints: cardTotals.totalPoints,
      totalStamps: cardTotals.totalStamps,
      totalRedeemed: cardTotals.totalRedeemed,
    },
    transactions: {
      earn: txByType.earn ?? { count: 0, delta: 0 },
      redeem: txByType.redeem ?? { count: 0, delta: 0 },
      adjust: txByType.adjust ?? { count: 0, delta: 0 },
      expire: txByType.expire ?? { count: 0, delta: 0 },
    },
    daily: filledDaily,
    topGuests: topGuestsRows.map((r) => ({
      cardId: r.cardId,
      cardNumber: r.cardNumber,
      // A card holder without a name is shown by the address only to those
      // who may see addresses.
      name: [r.firstName, r.lastName].filter(Boolean).join(" ") || (showContact ? r.email : null) || "—",
      email: showContact ? r.email : null,
      points: r.points,
      stamps: r.stamps,
      redeemed: r.redeemed,
      lastUsedAt: r.lastUsedAt,
    })),
    guestsHidden: !showGuests,
    rewards: rewardRows,
    rewardRedemptions: rewardCounts,
  });
}
