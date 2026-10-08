/**
 * recordEvent(): the one hook every mutation point calls.
 *
 *   await recordEvent(ctx, {
 *     action: "table.updated",
 *     entity: { type: "table", id: table.id, label: table.name },
 *     changes: diff(before, after, ["name", "minCapacity", "maxCapacity"]),
 *   });
 *
 * One call does four things:
 *  (a) writes the audit entry (who, what, when, the diff),
 *  (b) publishes a realtime event for the admin and the staff app,
 *  (c) queues push notifications, for the few events that notify devices,
 *  (d) queues the mail to the restaurant, for what a guest did online
 *      (lib/events/mail).
 *
 * Rules it keeps:
 *  - It never throws and never makes the caller's action fail. Whatever goes
 *    wrong is caught and logged.
 *  - Pass the transaction when the change happens in one: the audit entry,
 *    the realtime row and the push outbox row are then written in that
 *    transaction (inside a savepoint, so a failure here does not abort it).
 *    Without one they are written in a transaction of their own.
 *  - Realtime, push and mail happen after commit. All ride on one Postgres NOTIFY,
 *    which the database delivers on commit and drops on rollback, so there
 *    is nothing to schedule and nothing to undo.
 *  - An update that changed nothing (`changes: []`) records nothing.
 */
import { eq, sql } from "drizzle-orm";
import { db, type Database } from "@/lib/db";
import {
  apiKeys,
  auditLog,
  pushOutbox,
  realtimeEvents,
  restaurantMailOutbox,
  restaurants,
} from "@/lib/db/schema";
import { resolveActor, type EventBy, type ResolvedActor } from "./actor";
import { ACTIONS, REALTIME_TOPICS, type AuditAction } from "./catalogue";
import type { Change } from "./diff";
import { EVENTS_CHANNEL, type NotifyPayload } from "./channel";
import { mailDedupeKey, mailForEvent, type MailRequest } from "./mail/kinds";
import { scheduleMailDrain } from "./mail/schedule";
import { scheduleDrain } from "./push/drain";
import { ensureListening, onMailQueued, onPushQueued } from "./realtime";

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];

export type PushKind = "reservation.created" | "reservation.cancelled" | "reservation.arrived";

export type PushRequest = {
  kind: PushKind;
  reservationId: string;
  /** Short display facts only: a name, date, time, party size. */
  payload: { guestName: string; date: string; time: string; partySize: number };
};

export type EventInput = {
  action: AuditAction;
  /** Default: the restaurant of the context. null: not tied to one restaurant. */
  restaurantId?: string | null;
  organisationId?: string | null;
  entity?: { type: string; id?: string | null; label?: string | null };
  /** Replaces the default summary ("<action label>: <entity label>"). */
  summary?: string;
  /** Field-level diff. An empty list means "nothing changed": nothing is recorded. */
  changes?: Change[];
  /** Small extras, e.g. `{ source: "online" }`. Never payloads or secrets. */
  meta?: Record<string, unknown>;
  /** false: publish and notify only (follow-up effects of an audited action). */
  audit?: boolean;
  /** false: no realtime event. An object adds what subscribers filter on. */
  realtime?: false | { date?: string | null };
  push?: PushRequest | null;
  /**
   * The mail this event causes for the restaurant. Left out: decided from
   * the action and the actor (a guest's sign-up or activity booking).
   * null: none.
   */
  mail?: MailRequest | null;
  /**
   * The change affects what somebody may see or do: their open streams are
   * closed, so they reconnect and are authorised afresh.
   */
  reauthorize?: { userId?: string | null; deviceId?: string | null; everyone?: boolean };
};

const MAX_LABEL = 200;

function clip(value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  const v = String(value);
  return v.length > max ? `${v.slice(0, max - 1)}…` : v;
}

export function defaultSummary(action: AuditAction, entityLabel?: string | null): string {
  const label = ACTIONS[action].label;
  return entityLabel ? `${label}: ${entityLabel}` : label;
}

async function nameApiKey(actor: ResolvedActor, conn: Database | Tx): Promise<ResolvedActor> {
  if (actor.kind !== "api_key" || !actor.id) return actor;
  const [row] = await conn
    .select({ name: apiKeys.name })
    .from(apiKeys)
    .where(eq(apiKeys.id, actor.id))
    .limit(1);
  return row?.name ? { ...actor, name: `API-Schlüssel „${row.name}“` } : actor;
}

async function write(conn: Database | Tx, by: EventBy, event: EventInput): Promise<boolean> {
  const def = ACTIONS[event.action];
  const actor = await nameApiKey(resolveActor(by), conn);
  const restaurantId = event.restaurantId !== undefined ? event.restaurantId : actor.restaurantId;
  const organisationId =
    event.organisationId !== undefined ? event.organisationId : actor.organisationId;

  if (event.audit !== false) {
    await conn.insert(auditLog).values({
      restaurantId,
      organisationId,
      area: def.area,
      action: event.action,
      actorKind: actor.kind,
      actorId: clip(actor.id, 64),
      actorUserId: actor.userId,
      actorName: clip(actor.name, MAX_LABEL) ?? "Unbekannt",
      actorVia: actor.via,
      entityType: event.entity?.type ?? null,
      entityId: clip(event.entity?.id ?? null, 64),
      entityLabel: clip(event.entity?.label ?? null, MAX_LABEL),
      summary: event.summary ?? defaultSummary(event.action, event.entity?.label),
      changes: event.changes && event.changes.length > 0 ? event.changes : null,
      meta: event.meta && Object.keys(event.meta).length > 0 ? event.meta : null,
    });
  }

  const topic = "topic" in def ? def.topic : undefined;
  const publish = topic !== undefined && event.realtime !== false;
  const close = event.reauthorize;
  const push = event.push ?? null;
  const mail = event.mail !== undefined ? event.mail : mailForEvent(event, actor.kind);
  if (!publish && !close && !push && !mail) return false;

  // Realtime is per restaurant. An event of an organisation (its billing
  // state, mostly) goes to every restaurant of it.
  let targets: string[] = [];
  if (restaurantId) {
    targets = [restaurantId];
  } else if (organisationId && (publish || close?.everyone)) {
    const rows = await conn
      .select({ id: restaurants.id })
      .from(restaurants)
      .where(eq(restaurants.orgId, organisationId));
    targets = rows.map((r) => r.id);
  }

  const notify = (payload: NotifyPayload) =>
    // Delivered when the surrounding transaction commits, dropped if it rolls back.
    conn.execute(sql`SELECT pg_notify(${EVENTS_CHANNEL}, ${JSON.stringify(payload)})`);

  let notified = false;
  for (const target of targets) {
    const payload: NotifyPayload = { r: target };

    if (publish && topic) {
      const date = event.realtime ? (event.realtime.date ?? null) : null;
      const permission = REALTIME_TOPICS[topic];
      const [row] = await conn
        .insert(realtimeEvents)
        .values({
          restaurantId: target,
          topic,
          action: event.action,
          entityId: clip(event.entity?.id ?? null, 64),
          entityDate: date,
          permission,
        })
        .returning({ id: realtimeEvents.id });
      payload.i = row.id;
      payload.t = topic;
      payload.a = event.action;
      payload.e = event.entity?.id ?? null;
      payload.d = date;
      payload.p = permission;
    }

    if (close) {
      payload.c = {
        ...(close.userId ? { u: close.userId } : {}),
        ...(close.deviceId ? { d: close.deviceId } : {}),
        ...(close.everyone ? { all: true } : {}),
      };
    }

    // A push notification is always about one restaurant's reservation.
    if (push && restaurantId) {
      const [row] = await conn
        .insert(pushOutbox)
        .values({
          restaurantId,
          kind: push.kind,
          reservationId: push.reservationId,
          payload: push.payload,
          originDeviceId: actor.deviceId,
        })
        .returning({ id: pushOutbox.id });
      payload.o = row.id;
    }

    // So is a mail. The key lets each mail exist once: a second event about
    // the same thing (a repeated request, a retry) adds nothing.
    if (mail && restaurantId) {
      const [row] = await conn
        .insert(restaurantMailOutbox)
        .values({
          restaurantId,
          kind: mail.kind,
          entityId: mail.entityId,
          dedupeKey: mailDedupeKey(mail),
          payload: mail.payload ?? {},
        })
        .onConflictDoNothing({ target: [restaurantMailOutbox.restaurantId, restaurantMailOutbox.dedupeKey] })
        .returning({ id: restaurantMailOutbox.id });
      if (row) payload.m = row.id;
    }

    if (payload.i || payload.c || payload.o || payload.m) {
      await notify(payload);
      notified = true;
    }
  }

  // A person or device named without a restaurant (an account role changed,
  // a user was deleted): their streams are closed wherever they are open.
  if (!restaurantId && close && (close.userId || close.deviceId)) {
    await notify({
      r: "*",
      c: { ...(close.userId ? { u: close.userId } : {}), ...(close.deviceId ? { d: close.deviceId } : {}) },
    });
    notified = true;
  }
  return notified;
}

export async function recordEvent(by: EventBy, event: EventInput, tx?: Tx): Promise<void> {
  try {
    if (event.changes && event.changes.length === 0) return;
    const notified = tx
      ? await tx.transaction((savepoint) => write(savepoint, by, event))
      : await db.transaction((own) => write(own, by, event));
    // Inside a test runner the code under test runs in the test process:
    // there is no stream to serve, and a listening connection would keep the
    // worker alive. The drain is called by the tests themselves.
    if (notified && !process.env.VITEST) {
      // Make sure this process hears its own notifications: that is what
      // drains the push outbox and the mail outbox right after commit.
      onPushQueued(scheduleDrain);
      onMailQueued(scheduleMailDrain);
      void ensureListening();
    }
  } catch (err) {
    console.error(`[events] could not record ${event.action}:`, err);
  }
}

/** Several events of one request, in order. Same guarantees as recordEvent(). */
export async function recordEvents(by: EventBy, events: readonly EventInput[], tx?: Tx): Promise<void> {
  for (const event of events) await recordEvent(by, event, tx);
}
