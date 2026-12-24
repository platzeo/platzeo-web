/**
 * The calendar feed: a person's reservations of one restaurant for Google
 * Calendar, Outlook or Apple Calendar, at an address only they know.
 *
 * The address is the id of the feed with a MAC over id and version. It is
 * not stored; renewing raises the version, and the old address is nobody's.
 * (A new AUTH_SECRET does the same to every address.)
 *
 * Nothing is remembered about rights: every read asks what the person holds
 * in the restaurant now. Whoever leaves the team, or loses the right to see
 * reservations, has an address that answers 404. Without the right to see
 * all days it shows the day plan, as in the app.
 *
 * What it says: time, number of persons, tables, and the name when the
 * person chose so. Never contact data, wishes or notes: the calendar is on
 * somebody else's server.
 */
import { createHmac, timingSafeEqual } from "crypto";
import { and, asc, eq, gte, inArray, lte } from "drizzle-orm";
import { addDaysStr, todayStr, zonedDateTime } from "@/lib/dates";
import { db } from "@/lib/db";
import { calendarFeeds, guests, reservations, tables, users } from "@/lib/db/schema";
import { icalendar } from "@/lib/integrations/ical";
import { accessToRestaurant } from "@/lib/permissions/access";
import { reservationWindow } from "@/lib/permissions/day-plan";
import { tenantGate } from "@/lib/permissions/tenant";
import { appBaseUrl } from "@/lib/security";
import { reservationTableIds } from "@/lib/table-state";

const DAYS_BACK = 30;
const DAYS_AHEAD = 400;

type Feed = typeof calendarFeeds.$inferSelect;

function mac(id: string, version: number): Buffer | null {
  const secret = process.env.AUTH_SECRET || process.env.NEXTAUTH_SECRET;
  if (!secret) return null;
  const key = createHmac("sha256", secret).update("platzeo:calendar-feed:v1").digest();
  return createHmac("sha256", key).update(`${id}:${version}`).digest().subarray(0, 24);
}

const idBytes = (id: string) => Buffer.from(id.replace(/-/g, ""), "hex");

export function calendarFeedUrl(feed: Pick<Feed, "id" | "version">): string | null {
  const sum = mac(feed.id, feed.version);
  return sum && `${appBaseUrl()}/api/calendar/${Buffer.concat([idBytes(feed.id), sum]).toString("base64url")}.ics`;
}

async function feedOf(token: string): Promise<Feed | null> {
  const match = /^([A-Za-z0-9_-]{54})(?:\.ics)?$/.exec(token);
  if (!match) return null;
  const raw = Buffer.from(match[1], "base64url");
  if (raw.length !== 40) return null;
  const id = raw.toString("hex", 0, 16).replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, "$1-$2-$3-$4-$5");
  const [feed] = await db.select().from(calendarFeeds).where(eq(calendarFeeds.id, id)).limit(1);
  const sum = feed && mac(feed.id, feed.version);
  return sum && timingSafeEqual(sum, raw.subarray(16)) ? feed : null;
}

/** The calendar behind an address, or null when it stands for nothing any more. */
export async function readCalendarFeed(token: string, now: Date = new Date()): Promise<string | null> {
  const feed = await feedOf(token);
  if (!feed) return null;
  const { restaurantId } = feed;
  const [user] = await db
    .select({
      id: users.id,
      email: users.email,
      firstName: users.firstName,
      lastName: users.lastName,
      role: users.role,
      orgId: users.orgId,
    })
    .from(users)
    .where(eq(users.id, feed.userId))
    .limit(1);
  const access = user && (await accessToRestaurant(user, restaurantId));
  if (!access?.permissions.has("reservations.read")) return null;
  if (await tenantGate(access.restaurant, access.via, "reservations.read", access.permissions)) return null;

  const window = reservationWindow({ can: (p) => access.permissions.has(p) }, now) ?? {
    from: addDaysStr(todayStr(), -DAYS_BACK),
    to: addDaysStr(todayStr(), DAYS_AHEAD),
  };
  const [rows, names] = await Promise.all([
    db
      .select({ r: reservations, firstName: guests.firstName, lastName: guests.lastName })
      .from(reservations)
      .innerJoin(guests, eq(guests.id, reservations.guestId))
      .where(
        and(
          eq(reservations.restaurantId, restaurantId),
          gte(reservations.date, window.from),
          lte(reservations.date, window.to),
          inArray(reservations.status, ["pending", "confirmed", "seated", "completed"]),
        ),
      )
      .orderBy(asc(reservations.date), asc(reservations.time), asc(reservations.id)),
    db.select({ id: tables.id, name: tables.name }).from(tables).where(eq(tables.restaurantId, restaurantId)),
    db.update(calendarFeeds).set({ lastReadAt: now }).where(eq(calendarFeeds.id, feed.id)),
  ]);

  const tableName = new Map(names.map((t) => [t.id, t.name]));
  return icalendar(
    access.restaurant.name,
    rows.map(({ r, firstName, lastName }) => {
      const start = zonedDateTime(r.date, r.time.slice(0, 5));
      const persons = `${r.partySize} ${r.partySize === 1 ? "Person" : "Personen"}`;
      const at = reservationTableIds(r).flatMap((id) => tableName.get(id) ?? []);
      const pending = r.status === "pending";
      return {
        uid: `${r.id}@platzeo.de`,
        start,
        end: new Date(start.getTime() + r.durationMinutes * 60_000),
        summary: `${pending ? "Anfrage: " : ""}${feed.showNames ? `${`${firstName} ${lastName}`.trim()}, ` : ""}${persons}`,
        ...(at.length > 0 ? { description: `Tisch ${at.join(" + ")}` } : {}),
        url: `${appBaseUrl()}/admin/open?r=${restaurantId}&reservation=${r.id}`,
        confirmed: !pending,
        sequence: r.revision - 1,
        changedAt: r.updatedAt,
      };
    }),
  );
}
