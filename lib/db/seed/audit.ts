import type { Ctx } from "./context";
import { fixedHex, rng } from "./util";
import { orgId, restaurantId } from "./world";
// Relative imports of modules without server imports, like the rest of the
// seed: it runs through tsx outside Next.
import { ACTIONS, type AuditAction } from "../../events/catalogue";
import { shortDate, shortGuestName, shortTime } from "../../events/diff";

/**
 * Audit history, push registrations and a few queue rows for the test world,
 * on top of what the other seed files created.
 *
 *  - For every seeded reservation: how it came in and what became of it, by
 *    the kind of actor that would have done it (the guest online, staff at
 *    the phone, a tablet at the door, the cron for an expired verification).
 *  - A hand-written history for alte-muehle, hafenkueche and green-fork:
 *    opening hours, tables, team, roles, devices, keys, billing, a platform
 *    admin entering the restaurant, sign-ins and failed sign-ins. Names,
 *    devices and roles match the rest of the seed.
 *  - Organisation-level billing entries by Stripe and the cron, and platform
 *    actions on tenants.
 *  - A fake push token for every usable seeded device and preferences for
 *    one. The queues (push_outbox, push_deliveries, realtime_events) start
 *    empty, as they do in a fresh installation.
 *
 * Pure like the rest of the seed: it only changes ctx.rows and ctx.manifest.
 * Entries are pushed oldest first, so ids rise with time.
 */

type AuditRow = Ctx["rows"]["auditLog"][number];
type Change = { field: string; from: unknown; to: unknown };

type Person = { id: string; name: string; orgId: string | null };

const STATUS_SUMMARY: Record<string, string> = {
  seated: "Gast platziert",
  completed: "Reservierung abgeschlossen",
  no_show: "Als nicht erschienen markiert",
  confirmed: "Reservierung bestätigt",
};

export function seedAudit(ctx: Ctx) {
  const { clock, rows, manifest } = ctx;
  const out: AuditRow[] = [];

  // ── Lookups over what is already seeded ─────────────────────────
  const usersByEmail = new Map<string, Person>();
  const usersById = new Map<string, Person>();
  for (const u of rows.users) {
    const person = { id: u.id!, name: `${u.firstName} ${u.lastName}`.trim(), orgId: u.orgId ?? null };
    usersByEmail.set(u.email, person);
    usersById.set(u.id!, person);
  }
  const restaurantsById = new Map(rows.restaurants.map((r) => [r.id!, r]));
  const guestsById = new Map(rows.guests.map((g) => [g.id!, g]));
  const tablesById = new Map(rows.tables.map((t) => [t.id!, t]));

  const staffOf = new Map<string, { role: string; person: Person }[]>();
  for (const m of rows.userRestaurants) {
    const person = usersById.get(m.userId);
    if (!person) continue;
    const list = staffOf.get(m.restaurantId) ?? [];
    list.push({ role: m.role ?? "host", person });
    staffOf.set(m.restaurantId, list);
  }
  const devicesOf = new Map<string, { id: string; name: string; person: Person }[]>();
  for (const d of rows.staffDevices) {
    const person = usersById.get(d.userId);
    if (!person || d.lockedAt) continue;
    const list = devicesOf.get(d.restaurantId) ?? [];
    list.push({ id: d.id!, name: d.name ?? "Gerät", person });
    devicesOf.set(d.restaurantId, list);
  }

  // ── Builders ────────────────────────────────────────────────────
  type Actor = Pick<AuditRow, "actorKind" | "actorId" | "actorUserId" | "actorName" | "actorVia">;

  const user = (p: Person, via: string | null = null): Actor => ({
    actorKind: "user",
    actorId: p.id,
    actorUserId: p.id,
    actorName: p.name,
    actorVia: via,
  });
  const device = (d: { id: string; name: string; person: Person }): Actor => ({
    actorKind: "device",
    actorId: d.id,
    actorUserId: d.person.id,
    actorName: `${d.name} (${d.person.name})`,
    actorVia: "membership",
  });
  const guest = (id: string | null, name: string): Actor => ({
    actorKind: "guest",
    actorId: id,
    actorUserId: null,
    actorName: name,
    actorVia: null,
  });
  const system = (id: "stripe" | "cron" | "system"): Actor => ({
    actorKind: "system",
    actorId: id,
    actorUserId: null,
    actorName: id === "stripe" ? "Stripe" : id === "cron" ? "Automatisch (Zeitplan)" : "System",
    actorVia: null,
  });
  const nobody: Actor = { actorKind: "unknown", actorId: null, actorUserId: null, actorName: "Unbekannt", actorVia: null };

  function add(
    at: Date,
    actor: Actor,
    action: AuditAction,
    where: { restaurant?: string | null; organisation?: string | null },
    what: {
      entity?: { type: string; id?: string | null; label?: string | null };
      summary?: string;
      changes?: Change[];
      meta?: Record<string, unknown>;
    } = {},
  ) {
    if (at > clock.now) return;
    const restaurant = where.restaurant ?? null;
    const organisation =
      where.organisation !== undefined
        ? where.organisation
        : restaurant
          ? (restaurantsById.get(restaurant)?.orgId ?? null)
          : null;
    const label = what.entity?.label ?? null;
    out.push({
      createdAt: at,
      restaurantId: restaurant,
      organisationId: organisation,
      area: ACTIONS[action].area,
      action,
      ...actor,
      entityType: what.entity?.type ?? null,
      entityId: what.entity?.id ?? null,
      entityLabel: label,
      summary: what.summary ?? (label ? `${ACTIONS[action].label}: ${label}` : ACTIONS[action].label),
      changes: what.changes && what.changes.length > 0 ? what.changes : null,
      // The mark lets a re-seed with --keep-others remove exactly these rows.
      meta: { ...(what.meta ?? {}), seed: true },
    });
  }

  // ── 1. Reservations ─────────────────────────────────────────────
  for (const r of rows.reservations) {
    const restaurant = r.restaurantId;
    const g = guestsById.get(r.guestId);
    const guestName = shortGuestName(g);
    const label = `${guestName}, ${shortDate(r.date)} ${shortTime(r.time)} Uhr, ${r.partySize} Pers.`;
    const entity = { type: "reservation", id: r.id!, label };
    const rand = rng(`audit:${r.id}`);

    const staff = staffOf.get(restaurant) ?? [];
    const floor = staff.filter((s) => s.role === "host" || s.role === "manager" || s.role === "restaurant_owner");
    const someone = floor.length ? floor[Math.floor(rand() * floor.length)].person : null;
    const devices = devicesOf.get(restaurant) ?? [];
    const tablet = devices.length ? devices[Math.floor(rand() * devices.length)] : null;
    // At the door a tablet is used when there is one, otherwise a person in the admin.
    const atTheDoor: Actor | null = tablet && rand() < 0.6 ? device(tablet) : someone ? user(someone) : null;

    const source = r.source ?? "online";
    const createdAt = r.createdAt ?? clock.now;
    const instant = clock.on(r.date, shortTime(r.time));
    const table = r.tableId ? tablesById.get(r.tableId)?.name : null;
    const firstStatus = source === "walkin" ? "seated" : r.status === "pending" ? "pending" : "confirmed";

    const creator: Actor | null =
      source === "online" ? guest(r.guestId, guestName) : source === "walkin" ? atTheDoor : someone ? user(someone) : null;
    if (creator) {
      add(createdAt, creator, "reservation.created", { restaurant }, {
        entity,
        summary: `Reservierung angelegt: ${label}`,
        changes: [
          { field: "status", from: null, to: firstStatus },
          ...(table ? [{ field: "table", from: null, to: table }] : []),
        ],
        meta: { source },
      });
    }

    if (r.status === "cancelled") {
      const byGuest = source === "online" && rand() < 0.6;
      const actor = byGuest ? guest(r.guestId, guestName) : someone ? user(someone) : null;
      const at = new Date(Math.min(instant.getTime() - 3 * 3_600_000, createdAt.getTime() + 26 * 3_600_000));
      if (actor) {
        add(at > createdAt ? at : new Date(createdAt.getTime() + 3_600_000), actor, "reservation.cancelled", { restaurant }, {
          entity,
          summary: `Reservierung storniert: ${label}`,
          changes: [{ field: "status", from: firstStatus, to: "cancelled" }],
          meta: { source },
        });
      }
    } else if (r.status === "no_show" && atTheDoor) {
      add(new Date(instant.getTime() + 35 * 60_000), atTheDoor, "reservation.status", { restaurant }, {
        entity,
        summary: `${STATUS_SUMMARY.no_show}: ${label}`,
        changes: [{ field: "status", from: "confirmed", to: "no_show" }],
        meta: { source },
      });
    } else if ((r.status === "seated" || r.status === "completed") && source !== "walkin" && atTheDoor) {
      add(new Date(instant.getTime() + Math.floor(rand() * 8) * 60_000), atTheDoor, "reservation.status", { restaurant }, {
        entity,
        summary: `${STATUS_SUMMARY.seated}: ${label}`,
        changes: [{ field: "status", from: "confirmed", to: "seated" }],
        meta: { source },
      });
    }
    if (r.status === "completed" && atTheDoor) {
      add(r.updatedAt ?? new Date(instant.getTime() + 90 * 60_000), atTheDoor, "reservation.status", { restaurant }, {
        entity,
        summary: `${STATUS_SUMMARY.completed}: ${label}`,
        changes: [{ field: "status", from: "seated", to: "completed" }],
        meta: { source },
      });
    }
  }

  // ── 2. Hand-written history ─────────────────────────────────────
  const who = (email: string) => usersByEmail.get(email) ?? null;
  const paula = who("admin@platzeo.test");
  const support = who("support@platzeo.test");
  const gerhard = who("gruppe@wirtshausgruppe.test");
  const kathrin = who("kathrin.berger@wirtshausgruppe.test");
  const mehmet = who("leitung@alte-muehle.test");
  const lotte = who("service@alte-muehle.test");
  const jonas = who("jonas.weber@wirtshausgruppe.test");
  const derya = who("schichtleitung@alte-muehle.test");

  const muehle = restaurantId("alte-muehle");
  const muehleName = restaurantsById.get(muehle)?.name ?? "Gasthaus Alte Mühle";
  const muehleEntity = { type: "restaurant", id: muehle, label: muehleName };
  const kette = orgId("kette");
  const muehleDevices = rows.staffDevices.filter((d) => d.restaurantId === muehle);
  const deviceNamed = (name: string) => muehleDevices.find((d) => d.name === name) ?? null;

  if (paula && kathrin && mehmet && lotte) {
    const at = (days: number, time: string) => clock.at(-days, time);
    const here = { restaurant: muehle };

    add(at(340, "10:05"), user(paula, "platform"), "platform.restaurant.created", here, { entity: muehleEntity });
    add(at(338, "09:12"), user(kathrin), "auth.invite_accepted", { restaurant: null, organisation: kette }, {
      entity: { type: "user", id: kathrin.id, label: kathrin.name },
    });
    add(at(337, "14:30"), user(kathrin), "settings.hours.updated", here, {
      entity: muehleEntity,
      changes: [
        { field: "Montag", from: "11:30–14:30, 17:30–22:00", to: "geschlossen" },
        { field: "Sonntag", from: "geschlossen", to: "11:30–21:00" },
      ],
    });
    add(at(336, "11:02"), user(kathrin), "team.member.added", here, {
      entity: { type: "user", id: mehmet.id, label: mehmet.name },
      changes: [{ field: "role", from: null, to: "Manager" }],
    });
    add(at(330, "16:40"), user(mehmet), "table.created", here, { entity: { type: "table", label: "T14" }, changes: [{ field: "maxCapacity", from: null, to: 6 }] });
    add(at(330, "16:44"), user(mehmet), "area.created", here, { entity: { type: "area", label: "Wintergarten" } });
    add(at(301, "10:15"), user(kathrin), "team.member.added", here, {
      entity: { type: "user", id: lotte.id, label: lotte.name },
      changes: [{ field: "role", from: null, to: "Empfang" }],
    });
    add(at(260, "09:30"), user(mehmet), "settings.booking_rules.updated", here, {
      entity: muehleEntity,
      changes: [
        { field: "maxAdvanceDays", from: 30, to: 60 },
        { field: "maxPartySize", from: 8, to: 10 },
      ],
    });
    add(at(214, "15:20"), user(kathrin), "loyalty.program.updated", here, {
      entity: { type: "loyalty_program", label: "Stempelkarte" },
      changes: [{ field: "stampsRequired", from: 10, to: 8 }],
    });
    add(at(180, "12:05"), user(mehmet), "settings.booking_page.updated", here, {
      entity: muehleEntity,
      changes: [
        { field: "heroTitle", from: null, to: "(geändert)" },
        { field: "newsletterEnabled", from: false, to: true },
      ],
    });
    add(at(121, "17:10"), user(kathrin), "device.pairing.created", here, { entity: { type: "user", id: lotte.id, label: lotte.name } });
    const tablet = deviceNamed("Tablet Empfang");
    add(at(121, "17:12"), user(lotte), "device.paired", here, {
      entity: { type: "device", id: tablet?.id ?? null, label: "Tablet Empfang" },
    });
    const phone = deviceNamed("Handy Kathrin");
    add(at(80, "16:00"), user(kathrin), "device.paired", here, {
      entity: { type: "device", id: phone?.id ?? null, label: "Handy Kathrin" },
    });
    add(at(75, "11:25"), user(kathrin), "apikey.created", here, {
      entity: { type: "api_key", label: "Website" },
      changes: [{ field: "scopes", from: null, to: ["api.restaurants.read", "api.availability.read"] }],
    });
    add(at(61, "10:48"), user(mehmet), "webhook.created", here, {
      entity: { type: "webhook", label: "Kassensystem" },
      changes: [{ field: "events", from: null, to: ["reservation.created", "reservation.cancelled"] }],
    });
    add(at(40, "10:00"), user(kathrin), "role.created", here, {
      entity: { type: "role", label: "Schichtleitung" },
      changes: [{ field: "permissions", from: null, to: "20 Rechte" }],
    });
    if (derya) {
      add(at(40, "10:06"), user(kathrin), "team.member.added", here, {
        entity: { type: "user", id: derya.id, label: derya.name },
        changes: [{ field: "role", from: null, to: "Schichtleitung" }],
      });
    }
    if (gerhard) {
      add(at(31, "09:40"), user(gerhard, "organisation"), "access.entered", here, {
        entity: muehleEntity,
        summary: `Restaurant geöffnet als Organisationsinhaber: ${muehleName}`,
      });
      add(at(31, "09:46"), user(gerhard, "organisation"), "billing.plan.changed", here, {
        entity: { type: "organisation", id: kette, label: "Wirtshausgruppe Rhein-Main GmbH" },
        summary: "Tarif geändert: Pro → Kette, sofort",
        changes: [{ field: "plan", from: "pro", to: "kette" }],
      });
      add(at(31, "09:47"), system("stripe"), "billing.state.changed", { restaurant: null, organisation: kette }, {
        entity: { type: "organisation", id: kette, label: "Wirtshausgruppe Rhein-Main GmbH" },
        summary: "Tarif geändert: Pro → Kette",
        changes: [{ field: "plan", from: "pro", to: "kette" }],
      });
    }
    add(at(21, "14:02"), user(mehmet), "floorplan.updated", here, {
      entity: muehleEntity,
      changes: [{ field: "floorPlanElements", from: null, to: "(geändert)" }],
    });
    add(at(14, "11:31"), user(paula, "impersonation"), "access.entered", here, {
      entity: muehleEntity,
      summary: `Restaurant geöffnet als Plattform-Admin: ${muehleName}`,
    });
    add(at(14, "11:38"), user(paula, "impersonation"), "settings.profile.updated", here, {
      entity: muehleEntity,
      changes: [{ field: "phone", from: "06103 555 01 20", to: "06103 555 01 22" }],
    });
    add(at(14, "11:52"), user(paula, "impersonation"), "access.left", here, { entity: muehleEntity });
    const lockedTablet = muehleDevices.find((d) => d.lockedAt);
    add(at(10, "11:00"), user(kathrin), "device.locked", here, {
      entity: { type: "device", id: lockedTablet?.id ?? null, label: lockedTablet?.name ?? "Altes Tablet" },
      changes: [
        { field: "lockedReason", from: null, to: "Gerät wurde im Gastraum liegen gelassen und nicht wiedergefunden." },
      ],
    });
    if (jonas) {
      add(at(9, "18:20"), user(kathrin), "team.member.role_changed", here, {
        entity: { type: "user", id: jonas.id, label: jonas.name },
        changes: [{ field: "role", from: "Manager", to: "Empfang" }],
      });
    }
    if (support) {
      add(at(7, "13:05"), user(support, "support"), "access.entered", here, {
        entity: muehleEntity,
        summary: `Restaurant geöffnet als Plattform-Support (nur lesend): ${muehleName}`,
      });
      add(at(7, "13:19"), user(support, "support"), "access.left", here, { entity: muehleEntity });
    }
    for (const time of ["08:51", "08:52"]) {
      add(at(6, time), nobody, "auth.login_failed", { restaurant: null, organisation: kette }, {
        entity: { type: "user", id: mehmet.id, label: mehmet.name },
        summary: "Anmeldung fehlgeschlagen: falsches Passwort",
      });
    }
    add(at(6, "08:54"), user(mehmet), "auth.login", { restaurant: null, organisation: kette }, {
      entity: { type: "user", id: mehmet.id, label: mehmet.name },
    });
    add(at(2, "10:10"), user(kathrin), "settings.hours.updated", here, {
      entity: muehleEntity,
      changes: [{ field: "Sonntag", from: "11:30–21:00", to: "11:30–15:00" }],
    });
    add(at(1, "21:40"), user(mehmet), "loyalty.adjusted", here, {
      entity: { type: "loyalty_card", label: "H. Schneider" },
      summary: "Guthaben korrigiert: H. Schneider",
      changes: [{ field: "balance", from: 3, to: 5 }],
    });
    // Who was at work: one sign-in per working day of the last two weeks.
    for (let days = 13; days >= 0; days--) {
      if (clock.weekday(-days) === 0) continue; // closed on Mondays
      add(at(days, "10:5" + (days % 10)), user(kathrin), "auth.login", { restaurant: null, organisation: kette }, {
        entity: { type: "user", id: kathrin.id, label: kathrin.name },
      });
      add(at(days, "16:4" + (days % 10)), user(lotte), "auth.login", { restaurant: null, organisation: kette }, {
        entity: { type: "user", id: lotte.id, label: lotte.name },
      });
    }
  }

  // hafenkueche: a shorter history with its own people.
  const svenja = who("svenja.petersen@hafenkueche.test");
  const tjark = who("leitung@hafenkueche.test");
  const fenja = who("tresen@hafenkueche.test");
  const hafen = restaurantId("hafenkueche");
  const hafenEntity = { type: "restaurant", id: hafen, label: restaurantsById.get(hafen)?.name ?? "Hafenküche" };
  if (svenja && tjark && fenja) {
    const here = { restaurant: hafen };
    add(clock.at(-200, "09:20"), user(svenja), "team.member.added", here, {
      entity: { type: "user", id: tjark.id, label: tjark.name },
      changes: [{ field: "role", from: null, to: "Manager" }],
    });
    add(clock.at(-150, "13:00"), user(tjark), "settings.hours.updated", here, {
      entity: hafenEntity,
      changes: [{ field: "Freitag", from: "17:00–23:00", to: "17:00–01:00" }],
    });
    add(clock.at(-90, "11:11"), user(svenja), "billing.addon.changed", here, {
      entity: hafenEntity,
      summary: "Treueprogramm-Zusatz gebucht",
      changes: [{ field: "addonLoyalty", from: false, to: true }],
    });
    add(clock.at(-80, "16:02"), user(fenja), "device.paired", here, { entity: { type: "device", label: "Tresen-Tablet" } });
    add(clock.at(-12, "12:30"), user(tjark), "table.updated", here, {
      entity: { type: "table", label: "Kai 3" },
      changes: [{ field: "maxCapacity", from: 4, to: 6 }],
    });
    add(clock.at(-4, "17:45"), user(tjark), "settings.booking_rules.updated", here, {
      entity: hafenEntity,
      changes: [{ field: "requireEmailVerification", from: false, to: true }],
    });
  }

  // green-fork: the unrelated organisation. Nothing of this may show up elsewhere.
  const oliver = who("owner@green-fork.test");
  const hattie = who("host@green-fork.test");
  const fork = restaurantId("green-fork");
  if (oliver && hattie) {
    const here = { restaurant: fork };
    const forkEntity = { type: "restaurant", id: fork, label: restaurantsById.get(fork)?.name ?? "The Green Fork" };
    add(clock.at(-70, "10:00"), user(oliver), "team.member.added", here, {
      entity: { type: "user", id: hattie.id, label: hattie.name },
      changes: [{ field: "role", from: null, to: "Empfang" }],
    });
    add(clock.at(-20, "15:15"), user(oliver), "settings.booking_page.updated", here, {
      entity: forkEntity,
      changes: [{ field: "bookingLanguage", from: "de", to: "en" }],
    });
    add(clock.at(-3, "09:05"), user(oliver), "settings.profile.updated", here, {
      entity: forkEntity,
      changes: [{ field: "phone", from: null, to: "(geändert)" }],
    });
  }

  // ── 3. Organisation-level billing and platform actions ──────────
  const orgOf = (key: string) => restaurantsById.get(restaurantId(key))?.orgId ?? null;
  const orgEntity = (key: string) => {
    const id = orgOf(key);
    const name = rows.organisations.find((o) => o.id === id)?.name ?? "Organisation";
    return { type: "organisation", id, label: name };
  };

  const vesuvioOrg = orgOf("pizzeria-vesuvio");
  if (vesuvioOrg) {
    add(clock.at(-3, "00:05"), system("cron"), "billing.state.changed", { restaurant: null, organisation: vesuvioOrg }, {
      entity: orgEntity("pizzeria-vesuvio"),
      summary: "Abo pausiert: Testphase abgelaufen",
      changes: [
        { field: "billingStatus", from: "trialing", to: "paused" },
        { field: "pausedReason", from: null, to: "trial_ended" },
      ],
    });
  }
  if (paula) {
    const grill = restaurantId("grillhaus-feuerstelle");
    if (restaurantsById.has(grill)) {
      add(clock.at(-20, "15:30"), user(paula, "platform"), "platform.restaurant.status", { restaurant: grill }, {
        entity: { type: "restaurant", id: grill, label: restaurantsById.get(grill)!.name },
        changes: [{ field: "status", from: "active", to: "suspended" }],
      });
    }
  }

  // ── Insert order: oldest first ──────────────────────────────────
  out.sort((x, y) => x.createdAt!.getTime() - y.createdAt!.getTime());
  rows.auditLog.push(...out);

  // ── 4. Push: tokens, preferences, one delivered notification ────
  for (const d of rows.staffDevices) {
    if (d.lockedAt) continue;
    rows.staffPushTokens.push({
      deviceId: d.id!,
      restaurantId: d.restaurantId,
      // The fake transport accepts any token; nothing is sent anywhere.
      token: `fake-seed-${fixedHex(`push-token:${d.id}`, 24)}`,
      platform: "android",
      appVersion: d.appVersion ?? "1.0.0",
      createdAt: d.createdAt ?? clock.now,
      updatedAt: clock.minutesAgo(35),
    });
  }
  const ownersPhone = deviceNamed("Handy Kathrin");
  if (ownersPhone) {
    rows.staffPushPreferences.push({
      deviceId: ownersPhone.id!,
      newReservation: true,
      cancellation: true,
      guestArrival: false,
      quietOutsideHours: true,
      updatedAt: clock.at(-5, "09:00"),
    });
  }
  manifest.facts.push(
    {
      group: "Audit log",
      text: `${out.length} audit entries. alte-muehle has the long history (settings, team, roles, devices, billing, a platform admin and support entering, failed sign-ins); green-fork has its own few entries for cross-tenant checks. Open /admin/activity as an owner, /platform/activity as admin@platzeo.test.`,
    },
    {
      group: "Push",
      text: "Every usable seeded staff device has a fake push token (prefix fake-seed-). With the fake transport, notifications are recorded in push_deliveries and nothing is sent. \"Handy Kathrin\" has guest arrival switched off and is quiet outside opening hours. push_outbox, push_deliveries and realtime_events are queues and start empty.",
    },
  );
}
