/**
 * One text to a guest, built when it is sent, like the mails
 * (lib/events/mail/guest-build.ts): times and settings are read as they are
 * now. It comes on top of the mail and never instead of it, so a text that
 * cannot go out takes nothing from the guest.
 *
 * It goes to the number that was given with the reservation. The number of
 * the guest record follows whoever booked last with that e-mail address and
 * may be somebody else's.
 */
import { createHmac } from "crypto";
import { eq } from "drizzle-orm";
import { guestOrigin } from "@/lib/custom-domain/active";
import { db } from "@/lib/db";
import { organisations, reservationManageTokens, restaurants } from "@/lib/db/schema";
import { dateStrInTz } from "@/lib/dates";
import {
  earlierMessages,
  inQuestion,
  linkToken,
  loadReservationForMail,
  lockedByPlatform,
  type GuestMailRow,
  type MailLog,
} from "@/lib/events/mail/guest-build";
import type { GuestMailKind } from "@/lib/events/mail/guest-kinds";
import { decide } from "@/lib/events/mail/guest-rules";
import { reservationLabel } from "@/lib/events/reservations";
import { guestLangOf } from "@/lib/guest-language";
import { hashToken } from "@/lib/security";
import { defaultSender, guestText, mobileNumber, wantsText, type TextFacts } from "./rules";
import { loadSmsSettings } from "./settings";
import { senderIn, smsConfigured, type SmsMessage } from "./seven";

/**
 * What seven.io returns with its report: the row of the outbox and a MAC
 * over it. Another server that uses the same account (staging) has other
 * rows and another key, so a report about its texts is none of ours.
 */
const reportMac = (messageId: number) => linkToken(`sms-report:${messageId}`).slice(0, 22);
export const foreignIdOf = (messageId: number) => `platzeo-${messageId}-${reportMac(messageId)}`;
export function messageIdOf(foreignId: string): number | null {
  const id = Number(/^platzeo-(\d{1,15})-/.exec(foreignId)?.[1]);
  return id && foreignId === foreignIdOf(id) ? id : null;
}

/** A number as it is counted: nothing that could be read back. */
export const numberKey = (number: string) =>
  createHmac("sha256", process.env.AUTH_SECRET ?? "").update(`platzeo:sms-number:${number}`).digest("base64url");

export type BuiltText =
  | { skip: "outdated" | "told" | "gone" | "no_address" | "locked" | "no_credits" }
  | {
      message: SmsMessage;
      orgId: string;
      restaurant: { id: string; name: string };
      reservationId: string;
      about: string;
      log: MailLog;
    };

export async function buildGuestText(row: GuestMailRow, now: Date): Promise<BuiltText> {
  if (!row.entityId || !row.restaurantId) return { skip: "gone" };
  const [found, [house]] = await Promise.all([
    loadReservationForMail(row.entityId),
    db
      .select({ restaurant: restaurants, org: organisations.id })
      .from(restaurants)
      .leftJoin(organisations, eq(organisations.id, restaurants.orgId))
      .where(eq(restaurants.id, row.restaurantId))
      .limit(1),
  ]);
  if (!found || !house || found.reservation.restaurantId !== house.restaurant.id) return { skip: "gone" };
  const { reservation, guest, state } = found;
  const { restaurant, org } = house;
  const kind = row.kind as GuestMailKind;

  const decision = decide(inQuestion(row), state, await earlierMessages(row));
  if (!decision.send) return { skip: decision.reason };
  if (lockedByPlatform(restaurant)) return { skip: "locked" };
  const settings = await loadSmsSettings(restaurant.id);
  if (!smsConfigured() || !wantsText(settings, kind, reservation.date, row.createdAt)) return { skip: "outdated" };
  const to = mobileNumber(reservation.phone, restaurant.country);
  const from = to && senderIn(to.country, settings.sender || defaultSender(restaurant.name), settings.fromNumber);
  if (!to || !from) return { skip: "no_address" };
  if (!org) return { skip: "no_credits" };

  let url: string | null = null;
  if (kind !== "reservation.cancelled") {
    // Short, to fit; 132 bits are still nothing anybody finds by trying.
    const token = linkToken(`sms:${reservation.id}:${row.id}`).slice(0, 22);
    await db
      .insert(reservationManageTokens)
      .values({ reservationId: reservation.id, token: hashToken(token) })
      .onConflictDoNothing({ target: reservationManageTokens.token });
    url = `${await guestOrigin(restaurant.slug)}/r/${token}`;
  }
  const text = guestText({
    kind: kind as TextFacts["kind"],
    lang: guestLangOf(reservation, restaurant.bookingLanguage),
    restaurantName: restaurant.name,
    restaurantPhone: restaurant.phone,
    date: reservation.date,
    time: reservation.time.slice(0, 5),
    partySize: reservation.partySize,
    today: reservation.date === dateStrInTz(now),
    url,
  });
  return {
    message: { to: to.number, from, text, foreignId: foreignIdOf(row.id) },
    orgId: org,
    restaurant: { id: restaurant.id, name: restaurant.name },
    reservationId: reservation.id,
    about: state.about,
    log: {
      action: "reservation.sms_failed",
      entity: { type: "reservation", id: reservation.id, label: reservationLabel(reservation, guest) },
      date: reservation.date,
    },
  };
}
