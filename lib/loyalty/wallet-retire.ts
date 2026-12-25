/**
 * Passes of deleted loyalty cards. The card is gone here, but the pass in the
 * guest's wallet still shows the first name, so it has to be emptied there.
 *
 * Whoever deletes cards calls `leaveWallets` before, in the same transaction.
 * It writes down what the wallets need to find the passes
 * (`wallet_passes_to_empty`, no guest and no restaurant in it). After that:
 *  - Google Wallet: the pass lives at Google and is changed there.
 *  - Apple Wallet: the pass lives on the phone. We send a push, the phone asks
 *    which of its passes changed and fetches them, and gets an empty, void one
 *    (app/api/loyalty/apple-webservice).
 *
 * This is tried right after the deletion and every night (GET
 * /api/cron/events?job=prune) until it worked, for 30 days: the row exists
 * only to finish a deletion, and that is due within a month.
 */
import { and, desc, eq, inArray, isNull, lt, or, sql, type SQL } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import { loyaltyAppleDeviceRegistrations, loyaltyCards, walletPassesToEmpty } from "@/lib/db/schema";
import { safeEqual } from "@/lib/security";
import { sendPassPush } from "./apns";
import { emptyLoyaltyObject } from "./google-pass";
import { isAppleWalletConfigured, isGoogleWalletConfigured } from "./wallet-config";

type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

const KEPT_MS = 30 * 86_400_000;
/** Google does not refuse for so long because it is busy: somebody has to look. */
const WORRYING_MS = 7 * 86_400_000;
const BUDGET_MS = 45_000;
const AT_ONCE = 10;

/** Call it before the cards that match are deleted, in the same transaction. */
export async function leaveWallets(tx: Tx, cards: SQL): Promise<void> {
  const rows = await tx
    .select({
      id: loyaltyCards.id,
      googleObjectId: loyaltyCards.googleObjectId,
      serial: loyaltyCards.appleSerialNumber,
      token: loyaltyCards.qrToken,
      device: loyaltyAppleDeviceRegistrations.deviceLibraryIdentifier,
      pushToken: loyaltyAppleDeviceRegistrations.pushToken,
    })
    .from(loyaltyCards)
    .leftJoin(loyaltyAppleDeviceRegistrations, eq(loyaltyAppleDeviceRegistrations.cardId, loyaltyCards.id))
    .where(cards);
  const google = [...new Set(rows.flatMap((r) => r.googleObjectId ?? []))].map((googleObjectId) => ({ googleObjectId }));
  // A pass without a phone that registered can still be refreshed by hand.
  const apple = rows
    .filter((r) => r.serial || r.device)
    .map((r) => ({ appleSerial: r.serial ?? r.id, appleToken: r.token, appleDevice: r.device, applePushToken: r.pushToken }));
  for (const values of [google, apple]) {
    for (let i = 0; i < values.length; i += 1000) {
      await tx.insert(walletPassesToEmpty).values(values.slice(i, i + 1000)).onConflictDoNothing();
    }
  }
}

export type WalletsReport = { google: number; waiting: number; pushed: number; givenUp: number; broken?: true };

/** Empty what is left. Never throws for a wallet that does not answer. */
export async function emptyWallets(now: Date = new Date()): Promise<WalletsReport> {
  const old = await db
    .delete(walletPassesToEmpty)
    .where(lt(walletPassesToEmpty.createdAt, new Date(now.getTime() - KEPT_MS)))
    .returning({ googleObjectId: walletPassesToEmpty.googleObjectId });
  const givenUp = old.filter((r) => r.googleObjectId).length;
  if (givenUp > 0) console.error(`[loyalty] Google Wallet did not take the name off ${givenUp} deleted cards in 30 days`);

  const report: WalletsReport = { google: 0, waiting: 0, pushed: 0, givenUp };
  const started = Date.now();
  const each = async <T>(list: T[], run: (one: T) => Promise<void>) => {
    const worker = async () => {
      while (Date.now() - started < BUDGET_MS) {
        const one = list.pop();
        if (one === undefined) return;
        await run(one);
      }
    };
    await Promise.all(Array.from({ length: AT_ONCE }, worker));
  };
  // In any order: one that never works must not keep the others from their turn.
  const rows = await db.select().from(walletPassesToEmpty).orderBy(sql`random()`);

  if (isGoogleWalletConfigured()) {
    const passes = rows.filter((r) => r.googleObjectId);
    report.waiting = passes.length;
    let worrying = false;
    await each([...passes], async (row) => {
      try {
        await emptyLoyaltyObject(row.googleObjectId!);
        await db.delete(walletPassesToEmpty).where(eq(walletPassesToEmpty.id, row.id));
        report.google += 1;
        report.waiting -= 1;
      } catch (err) {
        if (now.getTime() - row.createdAt.getTime() > WORRYING_MS) worrying = true;
        console.error("[loyalty] Google Wallet did not empty the pass of a deleted card:", err instanceof Error ? err.name : "unknown");
      }
    });
    if (worrying || givenUp > 0) report.broken = true;
  }

  const passType = process.env.APPLE_WALLET_PASS_TYPE_ID?.trim();
  if (isAppleWalletConfigured() && passType) {
    await each(rows.filter((r) => r.applePushToken), async (row) => {
      const answer = await sendPassPush(row.applePushToken!, passType);
      if (answer === "sent") report.pushed += 1;
      // The phone has the pass no more.
      if (answer === "gone") await db.delete(walletPassesToEmpty).where(eq(walletPassesToEmpty.id, row.id));
    });
  }
  return report;
}

// ── What a phone asks (app/api/loyalty/apple-webservice) ──────────

/** The serials of this phone's passes that have to be emptied. It fetches them next. */
export async function passesToEmptyOn(device: string): Promise<{ serial: string; since: Date }[]> {
  const rows = await db
    .update(walletPassesToEmpty)
    .set({ appleListedAt: new Date() })
    .where(eq(walletPassesToEmpty.appleDevice, device))
    .returning({ serial: walletPassesToEmpty.appleSerial, since: walletPassesToEmpty.createdAt });
  return rows.flatMap((r) => (r.serial ? [{ serial: r.serial, since: r.since }] : []));
}

async function withToken(serial: string, token: string): Promise<(typeof walletPassesToEmpty.$inferSelect)[]> {
  const rows = await db
    .select()
    .from(walletPassesToEmpty)
    .where(eq(walletPassesToEmpty.appleSerial, serial))
    .orderBy(sql`${walletPassesToEmpty.appleListedAt} DESC NULLS LAST`, desc(walletPassesToEmpty.createdAt));
  return rows.filter((r) => r.appleToken && safeEqual(r.appleToken, token));
}

/** Is this the pass of a deleted card, and the right token for it? */
export const isPassToEmpty = async (serial: string, token: string): Promise<boolean> => (await withToken(serial, token)).length > 0;

/**
 * The phone has the empty pass. The call does not say which phone it was: when
 * several have the pass, it is the one that asked for its list last.
 */
export async function passWasEmptied(serial: string, token: string): Promise<void> {
  const rows = await withToken(serial, token);
  const [last] = rows;
  if (last && (rows.length === 1 || last.appleListedAt)) {
    await db.delete(walletPassesToEmpty).where(eq(walletPassesToEmpty.id, last.id));
  }
}

/** The guest took the pass off this phone. False: there is no such pass. */
export async function passWasRemoved(serial: string, token: string, device: string): Promise<boolean> {
  const rows = await withToken(serial, token);
  if (rows.length === 0) return false;
  const ids = rows.map((r) => r.id);
  await db
    .delete(walletPassesToEmpty)
    .where(and(inArray(walletPassesToEmpty.id, ids), or(eq(walletPassesToEmpty.appleDevice, device), isNull(walletPassesToEmpty.appleDevice))));
  return true;
}

// ── In-process trigger ────────────────────────────────────────────

const globalForWallets = globalThis as unknown as { __platzeoWalletsTimer?: ReturnType<typeof setTimeout> | null };

/** Soon, in this process, without anybody waiting for it. Call it after the commit; the rest is the cron's. */
export function scheduleEmptyingWallets(): void {
  // Inside a test runner the tests call it themselves.
  if (process.env.VITEST || globalForWallets.__platzeoWalletsTimer) return;
  const timer = setTimeout(() => {
    globalForWallets.__platzeoWalletsTimer = null;
    emptyWallets().catch((err) => console.error("[loyalty] could not empty passes of deleted cards:", err));
  }, 500);
  timer.unref?.();
  globalForWallets.__platzeoWalletsTimer = timer;
}
