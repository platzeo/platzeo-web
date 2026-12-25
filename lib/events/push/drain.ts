/**
 * Sends what is in the push outbox.
 *
 * Why an outbox and not "send after the response": the outbox row is written
 * in the transaction of the change, so a notification exists exactly when
 * the change does. A crash between the change and the send loses nothing;
 * the row is still there for the next drain. Sending never blocks the
 * request that caused it.
 *
 * Who drains:
 *  - every server process, right after commit: the NOTIFY of the change
 *    reaches its listening connection (lib/events/realtime.ts), which calls
 *    scheduleDrain();
 *  - the cron job (GET /api/cron/events?job=push, every minute) as the net
 *    under it.
 *
 * Several drains may run at once, in one process or in many:
 *  - a row is claimed with FOR UPDATE SKIP LOCKED and a two-minute lease, so
 *    two drains never work on the same row, and a row whose drain died is
 *    picked up again when the lease runs out;
 *  - every device gets a `push_deliveries` row per outbox row (unique), so a
 *    retried row skips the devices that already got theirs. The worst case
 *    after a crash is one repeated notification for one device, and it
 *    carries the same collapse key, so it replaces the first on the screen.
 *
 * Recipients are resolved here, at send time: devices of the same restaurant
 * that have a token, are not locked, still have a live session, whose person
 * is still a member, and whose effective permissions include reading
 * reservations (and the day of this one). Never the device that caused the
 * event.
 */
import { and, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import type { Broken } from "@/lib/cron";
import { db } from "@/lib/db";
import {
  customRoles,
  oauthTokens,
  pushDeliveries,
  pushOutbox,
  shifts,
  staffDevices,
  staffPushPreferences,
  staffPushTokens,
  userRestaurants,
} from "@/lib/db/schema";
import { dateStrInTz, dayOfWeekStr, minuteOfDayInTz } from "@/lib/dates";
import { reportError } from "@/lib/error-report";
import { devicePermissions, membershipPermissions } from "@/lib/permissions/access";
import { sanitizePermissions } from "@/lib/permissions/catalogue";
import { dayPlanWindowAt } from "@/lib/permissions/day-plan";
import type { PushKind } from "../record";
import { PREFERENCE_FOR_KIND, pushContent, type PushPayload } from "./content";
import { isWithinOpeningHours } from "./hours";
import { preferencesOfRow } from "./tokens";
import { getTransport, type PushTransport } from "./transport";

/**
 * Client id of staff-app sessions in `oauth_tokens`. The same value as
 * STAFF_APP_CLIENT_ID in lib/permissions/identity.ts; not imported from
 * there because that file pulls in the session library, and this one is
 * loaded wherever an event is recorded (cron, webhooks, scripts).
 */
const STAFF_APP_CLIENT_ID = "staff-app";

/** A notification that could not be sent within this time is dropped. */
export const PUSH_MAX_AGE_MS = 15 * 60_000;
export const PUSH_MAX_ATTEMPTS = 5;
const LEASE_SECONDS = 120;
const BATCH = 20;

export type DrainReport = {
  rows: number;
  sent: number;
  skipped: number;
  invalidTokens: number;
  failed: number;
  expired: number;
} & Broken;

type OutboxRow = typeof pushOutbox.$inferSelect;

function emptyReport(): DrainReport {
  return { rows: 0, sent: 0, skipped: 0, invalidTokens: 0, failed: 0, expired: 0 };
}

async function claim(now: Date): Promise<OutboxRow[]> {
  const result = await db.execute(sql`
    UPDATE push_outbox
    SET attempts = attempts + 1,
        next_attempt_at = ${now.toISOString()}::timestamptz + make_interval(secs => ${LEASE_SECONDS})
    WHERE id IN (
      SELECT id FROM push_outbox
      WHERE status = 'pending' AND next_attempt_at <= ${now.toISOString()}::timestamptz
      ORDER BY id
      LIMIT ${BATCH}
      FOR UPDATE SKIP LOCKED
    )
    RETURNING id
  `);
  const ids = (result as unknown as { id: number | string }[]).map((r) => Number(r.id));
  if (ids.length === 0) return [];
  return db.select().from(pushOutbox).where(inArray(pushOutbox.id, ids)).orderBy(pushOutbox.id);
}

async function finish(row: OutboxRow, status: "done" | "failed" | "expired", error: string | null, now: Date) {
  await db
    .update(pushOutbox)
    .set({ status, lastError: error, processedAt: now })
    .where(eq(pushOutbox.id, row.id));
}

type Recipient = {
  deviceId: string;
  token: string;
  /** null: gets the notification. Otherwise why not. */
  skip: string | null;
};

async function recipientsOf(row: OutboxRow, now: Date): Promise<Recipient[]> {
  const devices = await db
    .select({
      deviceId: staffDevices.id,
      token: staffPushTokens.token,
      devicePermissions: staffDevices.permissions,
      role: userRestaurants.role,
      customRoleId: userRestaurants.customRoleId,
      customRoleFound: customRoles.id,
      customRolePermissions: customRoles.permissions,
      newReservation: staffPushPreferences.newReservation,
      cancellation: staffPushPreferences.cancellation,
      guestArrival: staffPushPreferences.guestArrival,
      quietOutsideHours: staffPushPreferences.quietOutsideHours,
    })
    .from(staffPushTokens)
    .innerJoin(staffDevices, eq(staffDevices.id, staffPushTokens.deviceId))
    // No membership, no notification: the person left the team.
    .innerJoin(
      userRestaurants,
      and(
        eq(userRestaurants.userId, staffDevices.userId),
        eq(userRestaurants.restaurantId, staffDevices.restaurantId),
      ),
    )
    .leftJoin(
      customRoles,
      and(
        eq(customRoles.id, userRestaurants.customRoleId),
        eq(customRoles.restaurantId, userRestaurants.restaurantId),
      ),
    )
    .leftJoin(staffPushPreferences, eq(staffPushPreferences.deviceId, staffDevices.id))
    .where(and(eq(staffDevices.restaurantId, row.restaurantId), isNull(staffDevices.lockedAt)));
  if (devices.length === 0) return [];

  // A device whose sessions were all ended or have run out is signed out.
  const live = await db
    .selectDistinct({ deviceId: oauthTokens.deviceId })
    .from(oauthTokens)
    .where(
      and(
        inArray(
          oauthTokens.deviceId,
          devices.map((d) => d.deviceId),
        ),
        eq(oauthTokens.clientId, STAFF_APP_CLIENT_ID),
        isNull(oauthTokens.revokedAt),
        gt(oauthTokens.expiresAt, now),
      ),
    );
  const signedIn = new Set(live.map((l) => l.deviceId));

  const payload = row.payload as PushPayload;
  const window = dayPlanWindowAt(now);
  const preference = PREFERENCE_FOR_KIND[row.kind as PushKind];

  let open: boolean | null = null;
  const isOpen = async () => {
    if (open !== null) return open;
    const hours = await db
      .select({
        dayOfWeek: shifts.dayOfWeek,
        startTime: shifts.startTime,
        endTime: shifts.endTime,
        isActive: shifts.isActive,
      })
      .from(shifts)
      .where(eq(shifts.restaurantId, row.restaurantId));
    // lib/dates counts from Sunday, the shifts table from Monday.
    const weekday = (dayOfWeekStr(dateStrInTz(now)) + 6) % 7;
    open = isWithinOpeningHours(hours, weekday, minuteOfDayInTz(now));
    return open;
  };

  const out: Recipient[] = [];
  for (const d of devices) {
    const member = membershipPermissions({
      role: d.role,
      // The custom role was deleted or belongs elsewhere: the built-in role applies.
      customRoleId: d.customRoleFound ? d.customRoleId : null,
      customRolePermissions: d.customRolePermissions,
    });
    const held = devicePermissions(
      member,
      d.devicePermissions === null ? null : sanitizePermissions(d.devicePermissions),
    );
    const prefs = preferencesOfRow(d);

    let skip: string | null = null;
    if (d.deviceId === row.originDeviceId) skip = "origin";
    else if (!signedIn.has(d.deviceId)) skip = "signed_out";
    else if (!held.has("reservations.read")) skip = "permission";
    else if (
      !held.has("reservations.read_all") &&
      (payload.date < window.from || payload.date > window.to)
    ) {
      skip = "day_plan";
    } else if (preference && !prefs[preference]) skip = "preference";
    else if (prefs.quietOutsideOpeningHours && !(await isOpen())) skip = "quiet_hours";

    out.push({ deviceId: d.deviceId, token: d.token, skip });
  }
  return out;
}

async function sendRow(row: OutboxRow, transport: PushTransport, now: Date, report: DrainReport) {
  if (now.getTime() - row.createdAt.getTime() > PUSH_MAX_AGE_MS) {
    report.expired += 1;
    await finish(row, "expired", null, now);
    return;
  }
  if (!row.reservationId) {
    await finish(row, "failed", "no reservation", now);
    return;
  }

  const recipients = await recipientsOf(row, now);
  const content = pushContent(
    row.kind as PushKind,
    row.payload as PushPayload,
    { reservationId: row.reservationId, restaurantId: row.restaurantId },
    dateStrInTz(now),
  );

  let retry = false;
  let lastError: string | null = null;

  for (const r of recipients) {
    // One delivery row per device and outbox row. If it exists and is
    // settled, an earlier attempt already dealt with this device.
    const [existing] = await db
      .select({ id: pushDeliveries.id, status: pushDeliveries.status })
      .from(pushDeliveries)
      .where(and(eq(pushDeliveries.outboxId, row.id), eq(pushDeliveries.deviceId, r.deviceId)))
      .limit(1);
    if (existing && existing.status !== "pending" && existing.status !== "failed") continue;

    if (r.skip) {
      report.skipped += 1;
      if (!existing) {
        await db
          .insert(pushDeliveries)
          .values({
            outboxId: row.id,
            deviceId: r.deviceId,
            transport: transport.name,
            status: "skipped",
            reason: r.skip,
          })
          .onConflictDoNothing();
      }
      continue;
    }

    let deliveryId = existing?.id ?? null;
    if (deliveryId === null) {
      const [inserted] = await db
        .insert(pushDeliveries)
        .values({
          outboxId: row.id,
          deviceId: r.deviceId,
          transport: transport.name,
          status: "pending",
          title: content.title,
          body: content.body,
          data: content.data,
        })
        .onConflictDoNothing()
        .returning({ id: pushDeliveries.id });
      // Another drain got there first.
      if (!inserted) continue;
      deliveryId = inserted.id;
    }

    const result = await transport.send({
      token: r.token,
      title: content.title,
      body: content.body,
      data: content.data,
      collapseKey: content.collapseKey,
    });

    if (result.ok) {
      report.sent += 1;
      await db
        .update(pushDeliveries)
        .set({ status: "sent", sentAt: new Date(), error: null })
        .where(eq(pushDeliveries.id, deliveryId));
      await db
        .update(staffPushTokens)
        .set({ lastSentAt: new Date() })
        .where(eq(staffPushTokens.deviceId, r.deviceId));
    } else if (result.invalidToken) {
      report.invalidTokens += 1;
      await db
        .update(pushDeliveries)
        .set({ status: "invalid_token", error: result.error })
        .where(eq(pushDeliveries.id, deliveryId));
      // Only this exact token: the device may have registered a new one meanwhile.
      await db
        .delete(staffPushTokens)
        .where(and(eq(staffPushTokens.deviceId, r.deviceId), eq(staffPushTokens.token, r.token)));
    } else {
      report.failed += 1;
      lastError = result.error;
      if (result.retryable) retry = true;
      await db
        .update(pushDeliveries)
        .set({ status: "failed", error: result.error })
        .where(eq(pushDeliveries.id, deliveryId));
    }
  }

  if (retry && row.attempts < PUSH_MAX_ATTEMPTS) {
    // Back off: 30 s, 1 min, 2 min, 4 min. The age limit ends it anyway.
    const delay = 30 * 2 ** Math.max(0, row.attempts - 1);
    await db
      .update(pushOutbox)
      .set({ nextAttemptAt: new Date(now.getTime() + delay * 1000), lastError })
      .where(eq(pushOutbox.id, row.id));
    return;
  }
  await finish(row, lastError && retry ? "failed" : "done", lastError, now);
  // Not a device that is gone: Firebase was away for all attempts, or refuses us.
  if (lastError) {
    reportError(new Error("gave up a push notification"), {
      source: "push",
      restaurantId: row.restaurantId,
      note: lastError,
    });
  }
}

/**
 * Send everything that is due. Never throws.
 * `transport` and `now` are for the tests.
 */
export async function drainPushOutbox(
  options: { now?: Date; transport?: PushTransport | null } = {},
): Promise<DrainReport> {
  const report = emptyReport();
  const transport = options.transport !== undefined ? options.transport : getTransport();
  try {
    for (let round = 0; round < 25; round++) {
      const now = options.now ?? new Date();
      const rows = await claim(now);
      if (rows.length === 0) break;
      report.rows += rows.length;
      for (const row of rows) {
        try {
          if (!transport) {
            // Push is not configured: the row is settled without recipients.
            await finish(row, "done", "not configured", now);
          } else {
            await sendRow(row, transport, now, report);
          }
        } catch (err) {
          // The lease keeps the row for a later drain.
          console.error(`[push] could not send outbox row ${row.id}:`, err);
        }
      }
      if (rows.length < BATCH) break;
    }
  } catch (err) {
    report.broken = true;
    console.error("[push] drain failed:", err);
  }
  return report;
}

// ── In-process trigger ────────────────────────────────────────────

const globalForDrain = globalThis as unknown as {
  __platzeoPushDrain?: { running: boolean; again: boolean };
};

/**
 * Drain soon, without waiting for it. One drain at a time per process; a
 * request that arrives while one runs makes it run once more afterwards.
 */
export function scheduleDrain(): void {
  const state = (globalForDrain.__platzeoPushDrain ??= { running: false, again: false });
  if (state.running) {
    state.again = true;
    return;
  }
  state.running = true;
  setImmediate(async () => {
    try {
      do {
        state.again = false;
        await drainPushOutbox();
      } while (state.again);
    } finally {
      state.running = false;
    }
  });
}

/** Rows older than this are deleted by the retention job. */
export const PUSH_RETENTION_DAYS = 7;

export async function prunePush(now: Date = new Date()): Promise<number> {
  const before = new Date(now.getTime() - PUSH_RETENTION_DAYS * 86_400_000);
  // Deliveries go with their outbox row (cascade).
  const rows = await db
    .delete(pushOutbox)
    .where(lt(pushOutbox.createdAt, before))
    .returning({ id: pushOutbox.id });
  return rows.length;
}
