/**
 * Notification settings of a restaurant and who its mails go to.
 */
import { and, eq } from "drizzle-orm";
import { db } from "@/lib/db";
import { restaurantNotificationSettings, restaurants, userRestaurants, users } from "@/lib/db/schema";
import { isPlaceholderEmail } from "@/lib/guest-placeholder";
import {
  DEFAULT_NOTIFICATION_SETTINGS,
  MAX_NOTIFICATION_RECIPIENTS,
  type NewReservationMode,
  type NotificationSettings,
} from "./kinds";

type Row = typeof restaurantNotificationSettings.$inferSelect;

const MODES: readonly NewReservationMode[] = ["each", "daily", "off"];

/** The same loose check as the profile form: something@something.tld. */
export function isMailAddress(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= 255 &&
    /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/.test(value) &&
    !isPlaceholderEmail(value)
  );
}

/** Trimmed, lower-cased, without duplicates, in the order given. */
export function cleanAddresses(values: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of values) {
    const address = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!address || seen.has(address)) continue;
    seen.add(address);
    out.push(address);
  }
  return out;
}

export function settingsOfRow(row: Row | null | undefined): NotificationSettings {
  if (!row) return { ...DEFAULT_NOTIFICATION_SETTINGS, recipients: [] };
  return {
    recipients: cleanAddresses(Array.isArray(row.recipients) ? row.recipients : [])
      .filter(isMailAddress)
      .slice(0, MAX_NOTIFICATION_RECIPIENTS),
    newRequest: row.newRequest,
    newReservation: MODES.includes(row.newReservation) ? row.newReservation : "each",
    guestCancellation: row.guestCancellation,
    eventSignup: row.eventSignup,
    activityBooking: row.activityBooking,
  };
}

export async function loadNotificationSettings(restaurantId: string): Promise<NotificationSettings> {
  const [row] = await db
    .select()
    .from(restaurantNotificationSettings)
    .where(eq(restaurantNotificationSettings.restaurantId, restaurantId))
    .limit(1);
  return settingsOfRow(row);
}

export type Recipients = {
  addresses: string[];
  /** Where they come from: chosen in the settings, the restaurant's address, or its owners. */
  source: "settings" | "restaurant" | "owners" | "none";
};

/**
 * Who the mails of a restaurant go to: the addresses chosen in the
 * settings; without any, the restaurant's own address; without that, the
 * people who own the restaurant.
 */
export async function resolveRecipients(
  restaurantId: string,
  settings: Pick<NotificationSettings, "recipients">,
  restaurantEmail?: string | null,
): Promise<Recipients> {
  const chosen = cleanAddresses(settings.recipients).filter(isMailAddress).slice(0, MAX_NOTIFICATION_RECIPIENTS);
  if (chosen.length > 0) return { addresses: chosen, source: "settings" };

  let own = restaurantEmail;
  if (own === undefined) {
    const [row] = await db
      .select({ email: restaurants.email })
      .from(restaurants)
      .where(eq(restaurants.id, restaurantId))
      .limit(1);
    own = row?.email ?? null;
  }
  const ownAddress = cleanAddresses([own]).filter(isMailAddress);
  if (ownAddress.length > 0) return { addresses: ownAddress, source: "restaurant" };

  const owners = await db
    .select({ email: users.email })
    .from(userRestaurants)
    .innerJoin(users, eq(users.id, userRestaurants.userId))
    .where(and(eq(userRestaurants.restaurantId, restaurantId), eq(userRestaurants.role, "restaurant_owner")))
    .orderBy(userRestaurants.createdAt);
  const ownerAddresses = cleanAddresses(owners.map((o) => o.email))
    .filter(isMailAddress)
    .slice(0, MAX_NOTIFICATION_RECIPIENTS);
  return ownerAddresses.length > 0
    ? { addresses: ownerAddresses, source: "owners" }
    : { addresses: [], source: "none" };
}

/** The owners of a restaurant, its own and those of its organisation, for mails about money. */
export async function resolveOwners(restaurantId: string): Promise<Recipients> {
  const [own, above] = await Promise.all([
    db
      .select({ email: users.email })
      .from(userRestaurants)
      .innerJoin(users, eq(users.id, userRestaurants.userId))
      .where(and(eq(userRestaurants.restaurantId, restaurantId), eq(userRestaurants.role, "restaurant_owner"))),
    db
      .select({ email: users.email })
      .from(restaurants)
      .innerJoin(users, and(eq(users.orgId, restaurants.orgId), eq(users.role, "org_owner")))
      .where(eq(restaurants.id, restaurantId)),
  ]);
  const addresses = cleanAddresses([...own, ...above].map((o) => o.email)).filter(isMailAddress);
  return { addresses, source: addresses.length > 0 ? "owners" : "none" };
}

// ── Input of the settings form ────────────────────────────────────

export type SettingsInput =
  | { ok: true; settings: NotificationSettings }
  | { ok: false; errors: Record<string, string> };

/**
 * Checks what PUT /api/admin/settings/notifications was sent. Fields that
 * are left out keep their current value.
 */
export function parseSettingsInput(body: Record<string, unknown>, current: NotificationSettings): SettingsInput {
  const errors: Record<string, string> = {};
  const next: NotificationSettings = { ...current, recipients: [...current.recipients] };

  if (body.recipients !== undefined) {
    if (!Array.isArray(body.recipients)) {
      errors.recipients = "Bitte geben Sie die Adressen als Liste an.";
    } else {
      const cleaned = cleanAddresses(body.recipients);
      const wrong = body.recipients.some((v) => typeof v !== "string") || cleaned.some((a) => !isMailAddress(a));
      if (wrong) errors.recipients = "Bitte geben Sie gültige E-Mail-Adressen ein.";
      else if (cleaned.length > MAX_NOTIFICATION_RECIPIENTS) {
        errors.recipients = `Höchstens ${MAX_NOTIFICATION_RECIPIENTS} Adressen.`;
      } else next.recipients = cleaned;
    }
  }

  for (const key of ["newRequest", "guestCancellation", "eventSignup", "activityBooking"] as const) {
    if (body[key] === undefined) continue;
    if (typeof body[key] !== "boolean") errors[key] = "Bitte wählen Sie Ja oder Nein.";
    else next[key] = body[key];
  }

  if (body.newReservation !== undefined) {
    if (typeof body.newReservation !== "string" || !MODES.includes(body.newReservation as NewReservationMode)) {
      errors.newReservation = "Bitte wählen Sie eine der drei Möglichkeiten.";
    } else next.newReservation = body.newReservation as NewReservationMode;
  }

  return Object.keys(errors).length > 0 ? { ok: false, errors } : { ok: true, settings: next };
}
