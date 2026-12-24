/**
 * The file a guest downloads from the account settings: the account and, per
 * restaurant, what is held there under the account's address.
 *
 * Pure: no database, no clock. `account-data.ts` collects the rows and this
 * module words them, in German (the keys of the file a restaurant hands out,
 * app/api/admin/guests/_lib/export-format.ts) or, for an account whose
 * language is English, with English keys and values.
 *
 * Left out in both: what a restaurant wrote for its own use. That is the
 * staff note on the guest, the internal note on a loyalty card, the reason
 * staff typed on a single loyalty booking, and the no-show counter. The
 * restaurant hands those out on request through its own export, and the
 * file's note says so. The note on a reservation, an event sign-up or an
 * activity booking stays in: it is the guest's own wish from the booking
 * form (staff can add to it), and the guest reads it in the confirmation
 * mail and on the page behind the manage link anyway.
 */
import { exportAsObject, type GuestExport } from "@/app/api/admin/guests/_lib/export-format";
import { displayEmail } from "@/lib/guest-placeholder";
import type { GuestAccountLang } from "@/lib/guest-account-texts";

export type AccountForExport = {
  email: string;
  firstName: string;
  lastName: string;
  phone: string | null;
  locale: string | null;
  hasPassword: boolean;
  emailVerifiedAt: Date | null;
  lastLoginAt: Date | null;
  createdAt: Date | null;
};

export const ACCOUNT_EXPORT_NOTE: Record<GuestAccountLang, string> = {
  de: "Diese Datei enthält, was zu Ihrem Gastkonto bei platzeo gespeichert ist: Ihre Kontodaten und, je Restaurant, was dort unter Ihrer E-Mail-Adresse geführt wird. Nicht enthalten ist, was ein Restaurant für sich selbst vermerkt hat: Notizen zu Ihrer Person und zu Ihrer Treuekarte, der Grund einzelner Buchungen auf der Karte und die Zahl nicht wahrgenommener Reservierungen. Darüber gibt Ihnen das jeweilige Restaurant Auskunft.",
  en: "This file holds what is stored for your platzeo guest account: your account details and, per restaurant, what is kept there under your e-mail address. Not included is what a restaurant noted for its own use: notes about you and about your loyalty card, the reason given for a single booking on the card, and the number of reservations you did not show up for. Each restaurant informs you about those on request.",
};

/** "platzeo-meine-daten-2026-10-08.json" / "platzeo-my-data-2026-10-08.json" */
export function accountExportFileName(lang: GuestAccountLang, day: string): string {
  return lang === "en" ? `platzeo-my-data-${day}.json` : `platzeo-meine-daten-${day}.json`;
}

const iso = (value: Date | null) => (value ? value.toISOString() : null);

// ── German ────────────────────────────────────────────────────────

function restaurantBlockDe(data: GuestExport) {
  const worded = exportAsObject(data);
  const { notizen: _notes, noShows: _noShows, ...gast } = worded.gast;
  void _notes;
  void _noShows;
  return {
    ...worded,
    gast,
    treuekarten: worded.treuekarten.map(({ interneNotiz: _internal, buchungen, ...card }) => {
      void _internal;
      return {
        ...card,
        // Kind, value and time; the reason is the restaurant's own remark.
        buchungen: buchungen.map(({ notiz: _reason, ...booking }) => {
          void _reason;
          return booking;
        }),
      };
    }),
  };
}

// ── English ───────────────────────────────────────────────────────

const RESERVATION_STATUS_EN: Record<string, string> = {
  pending: "Request",
  confirmed: "Confirmed",
  seated: "Seated",
  completed: "Completed",
  cancelled: "Cancelled",
  no_show: "No-show",
};
const SOURCE_EN: Record<string, string> = {
  online: "Online",
  phone: "Phone",
  walkin: "Walk-in",
  google: "Google",
  directory: "Directory",
  api: "API",
};
const CARD_STATUS_EN: Record<string, string> = { active: "Active", blocked: "Blocked", expired: "Expired" };
const TRANSACTION_TYPE_EN: Record<string, string> = {
  earn: "Credit",
  redeem: "Redemption",
  adjust: "Correction",
  expire: "Expiry",
};
const SIGNUP_STATUS_EN: Record<string, string> = { pending: "Open", confirmed: "Confirmed", cancelled: "Cancelled" };
const word = (map: Record<string, string>, key: string) => map[key] ?? key;

function restaurantBlockEn(data: GuestExport) {
  const g = data.guest;
  return {
    exportedAt: iso(data.exportedAt),
    restaurant: data.restaurantName,
    guest: {
      firstName: g.firstName,
      lastName: g.lastName,
      email: displayEmail(g.email),
      phone: g.phone ?? "",
      newsletter: g.marketingConsent,
      newsletterConsentGivenAt: iso(g.marketingConsentAt),
      newsletterConsentText: g.marketingConsentText ?? "",
      newsletterService: g.newsletterAsked?.service ?? "",
      newsletterConfirmationAskedAt: iso(g.newsletterAsked?.at ?? null),
      guestAccount: g.hasAccount,
      createdAt: iso(g.createdAt),
      updatedAt: iso(g.updatedAt),
    },
    reservations: data.reservations.map((r) => ({
      date: r.date,
      time: r.time.slice(0, 5),
      guests: r.partySize,
      durationMinutes: r.durationMinutes,
      status: word(RESERVATION_STATUS_EN, r.status),
      table: r.tables.join(" + "),
      occasion: r.occasion ?? "",
      notes: r.notes ?? "",
      additionalDetails: r.customFields.map((f) => ({ question: f.label, answer: f.value })),
      channel: word(SOURCE_EN, r.source),
      createdAt: iso(r.createdAt),
    })),
    loyaltyCards: data.loyaltyCards.map((c) => ({
      cardNumber: c.cardNumber,
      status: word(CARD_STATUS_EN, c.status),
      reward: c.rewardTitle,
      stamps: c.stampCount,
      points: c.pointsBalance,
      redeemed: c.redeemedCount,
      issuedAt: iso(c.issuedAt),
      lastUsedAt: iso(c.lastUsedAt),
      validUntil: iso(c.expiresAt),
      consentGivenAt: iso(c.consentAt),
      consentText: c.consentText ?? "",
      bookings: c.transactions.map((t) => ({
        time: iso(t.createdAt),
        type: word(TRANSACTION_TYPE_EN, t.type),
        value: t.delta,
      })),
    })),
    events: data.eventSignups.map((s) => ({
      event: s.eventTitle,
      startsAt: iso(s.startsAt),
      firstName: s.firstName,
      lastName: s.lastName,
      email: displayEmail(s.email),
      phone: s.phone ?? "",
      guests: s.partySize,
      status: word(SIGNUP_STATUS_EN, s.status),
      notes: s.notes ?? "",
      signedUpAt: iso(s.createdAt),
    })),
    activities: data.resourceBookings.map((b) => ({
      activity: b.resourceName,
      startsAt: iso(b.startsAt),
      endsAt: iso(b.endsAt),
      guests: b.partySize,
      status: word(RESERVATION_STATUS_EN, b.status),
      priceEuro: b.priceCents / 100,
      notes: b.notes ?? "",
      channel: word(SOURCE_EN, b.source),
      bookedAt: iso(b.createdAt),
    })),
  };
}

// ── The file ──────────────────────────────────────────────────────

const byRestaurant = (a: { restaurant: string }, b: { restaurant: string }) =>
  a.restaurant.localeCompare(b.restaurant, "de");

/** The whole file as a plain object; instants as ISO strings. */
export function accountExportObject(
  lang: GuestAccountLang,
  account: AccountForExport,
  restaurants: GuestExport[],
  exportedAt: Date,
) {
  if (lang === "en") {
    return {
      exportedAt: exportedAt.toISOString(),
      note: ACCOUNT_EXPORT_NOTE.en,
      account: {
        email: account.email,
        firstName: account.firstName,
        lastName: account.lastName,
        phone: account.phone ?? "",
        language: account.locale ?? "de",
        passwordSet: account.hasPassword,
        emailConfirmedAt: iso(account.emailVerifiedAt),
        lastSignInAt: iso(account.lastLoginAt),
        createdAt: iso(account.createdAt),
      },
      restaurants: restaurants.map(restaurantBlockEn).sort(byRestaurant),
    };
  }
  return {
    exportiertAm: exportedAt.toISOString(),
    hinweis: ACCOUNT_EXPORT_NOTE.de,
    konto: {
      email: account.email,
      vorname: account.firstName,
      nachname: account.lastName,
      telefon: account.phone ?? "",
      sprache: account.locale ?? "de",
      passwortGesetzt: account.hasPassword,
      emailBestaetigtAm: iso(account.emailVerifiedAt),
      letzteAnmeldungAm: iso(account.lastLoginAt),
      angelegtAm: iso(account.createdAt),
    },
    restaurants: restaurants.map(restaurantBlockDe).sort(byRestaurant),
  };
}
