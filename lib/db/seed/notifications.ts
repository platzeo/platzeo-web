import type { Ctx } from "./context";
import { restaurantId } from "./world";

/**
 * E-mail notifications to the restaurant (lib/events/mail), one of each kind
 * of setting. A restaurant without a row has the defaults: everything on,
 * to the restaurant's own address, else to its owners. Most seeded
 * restaurants are left like that on purpose.
 *
 *  - weinstube-rebstock (request mode): two recipients of its own, every
 *    mail on. Requests are what this restaurant lives on.
 *  - alte-muehle (instant confirmation, busy): the summary in the morning
 *    instead of a mail per reservation.
 *  - hafenkueche (e-mail verification): confirmed reservations switched
 *    off, sign-ups and activities off; requests and cancellations stay.
 *  - grillhaus-feuerstelle (locked by the platform): settings exist, and
 *    nothing may ever be sent.
 */
export function seedNotifications(ctx: Ctx) {
  const have = new Set(ctx.rows.restaurants.map((r) => r.id));
  const settings: (typeof ctx.rows.restaurantNotificationSettings)[number][] = [
    {
      restaurantId: restaurantId("weinstube-rebstock"),
      recipients: ["reservierung@weinstube-rebstock.test", "jonas.weber@wirtshausgruppe.test"],
    },
    {
      restaurantId: restaurantId("alte-muehle"),
      recipients: ["reservierung@alte-muehle.test"],
      newReservation: "daily",
    },
    {
      restaurantId: restaurantId("hafenkueche"),
      newReservation: "off",
      eventSignup: false,
      activityBooking: false,
    },
    {
      restaurantId: restaurantId("grillhaus-feuerstelle"),
      recipients: ["inhaber@grillhaus-feuerstelle.test"],
    },
  ];
  for (const row of settings) {
    if (!have.has(row.restaurantId)) continue;
    ctx.rows.restaurantNotificationSettings.push({ updatedAt: ctx.clock.now, ...row });
  }
  ctx.manifest.facts.push({
    group: "E-mail notifications to the restaurant",
    text:
      "weinstube-rebstock mails two addresses of its own (reservierung@weinstube-rebstock.test, jonas.weber@wirtshausgruppe.test); " +
      "alte-muehle gets one summary in the morning instead of a mail per reservation (to reservierung@alte-muehle.test); " +
      "hafenkueche only hears about requests and cancellations, at its profile address; " +
      "grillhaus-feuerstelle is locked, so nothing is sent. Every other restaurant has no row: all mails on, to the profile address, else to the owners.",
  });
}
