import { type NextRequest } from "next/server";
import { db } from "@/lib/db";
import {
  loyaltyPrograms,
  loyaltyCards,
  loyaltyTransactions,
  loyaltyRewards,
  guests,
} from "@/lib/db/schema";
import { eq, and, gte, lte, sql, desc } from "drizzle-orm";
import { authorize } from "@/lib/permissions/authorize";

function isoDate(d: Date): string {
  return d.toISOString().split("T")[0];
}

function parseDateParam(value: string | null, fallback: string): string {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return fallback;
  return value;
}

export async function GET(request: NextRequest) {
  const ctx = await authorize("analytics.read");
  if (ctx instanceof Response) return ctx;
  const restaurantId = ctx.restaurantId;

  const today = new Date();
  const defaultFrom = new Date(today);
  defaultFrom.setDate(today.getDate() - 29);

  const from = parseDateParam(
    request.nextUrl.searchParams.get("from"),
    isoDate(defaultFrom),
  );
  const to = parseDateParam(
    request.nextUrl.searchParams.get("to"),
    isoDate(today),
  );

  const fromDate = new Date(from + "T00:00:00Z");
  const toExclusive = new Date(to + "T00:00:00Z");
  toExclusive.setUTCDate(toExclusive.getUTCDate() + 1);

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
    lte(loyaltyTransactions.createdAt, toExclusive),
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
        active: sql<number>`count(*) filter (where ${loyaltyCards.status} = 'active')::int`,
        blocked: sql<number>`count(*) filter (where ${loyaltyCards.status} = 'blocked')::int`,
        expired: sql<number>`count(*) filter (where ${loyaltyCards.status} = 'expired')::int`,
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
          lte(loyaltyCards.issuedAt, toExclusive),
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
        date: sql<string>`to_char(${loyaltyTransactions.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`,
        earn: sql<number>`count(*) filter (where ${loyaltyTransactions.type} = 'earn')::int`,
        redeem: sql<number>`count(*) filter (where ${loyaltyTransactions.type} = 'redeem')::int`,
        earnDelta: sql<number>`coalesce(sum(${loyaltyTransactions.delta}) filter (where ${loyaltyTransactions.type} = 'earn'), 0)::int`,
        redeemDelta: sql<number>`coalesce(sum(${loyaltyTransactions.delta}) filter (where ${loyaltyTransactions.type} = 'redeem'), 0)::int`,
      })
      .from(loyaltyTransactions)
      .innerJoin(loyaltyCards, eq(loyaltyTransactions.cardId, loyaltyCards.id))
      .where(txInRange)
      .groupBy(sql`to_char(${loyaltyTransactions.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`)
      .orderBy(sql`to_char(${loyaltyTransactions.createdAt} at time zone 'UTC', 'YYYY-MM-DD')`),

    // Top 10 guests by current balance
    db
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
      .limit(10),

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
          lte(loyaltyTransactions.createdAt, toExclusive),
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
  const start = new Date(from + "T00:00:00");
  const end = new Date(to + "T00:00:00");
  for (let d = new Date(start); d <= end; d.setDate(d.getDate() + 1)) {
    const key = isoDate(d);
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
      name: [r.firstName, r.lastName].filter(Boolean).join(" ") || r.email || "—",
      email: r.email,
      points: r.points,
      stamps: r.stamps,
      redeemed: r.redeemed,
      lastUsedAt: r.lastUsedAt,
    })),
    rewards: rewardRows,
    rewardRedemptions: rewardCounts,
  });
}
