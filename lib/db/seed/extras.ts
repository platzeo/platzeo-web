import { hashToken } from "../../security";
import { computeResourcePriceCents, type ResourcePriceMode } from "../../resource-pricing";
import { WEBHOOK_EVENTS } from "../../webhooks";
import type * as schema from "../schema";
import type { Ctx, Plan } from "./context";
import type { Venue } from "./floor";
import { guestAccountId } from "./accounts";
import { guestEmail, PEOPLE } from "./bookings";
import { restaurantId, userId } from "./world";
import { fixedCrockford, fixedHex, fixedToken, pick, rng, toTime, uid } from "./util";

/**
 * Loyalty, events, resources, webhooks, funnel tracking and the Stripe event
 * log, plus the placeholder for subscription data the schema lacks.
 */

// ─── Loyalty ────────────────────────────────────────────────────────

/** Same normalisation as cleanName() in lib/loyalty/short-hash.ts. */
function programSlug(name: string, key: string): string {
  const cleaned = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/ß/g, "ss")
    .replace(/[^a-zA-Z0-9]/g, "")
    .toUpperCase();
  return (cleaned.slice(0, 3).padEnd(3, "X") + fixedCrockford(`loyalty-slug:${key}`, 3)).slice(0, 6);
}

/**
 * Card history as a compact script:
 *   "e*9"  nine earn events (one stamp, or pointsPerVisit points each)
 *   "r"    redeem (stampsRequired stamps) · "r:100" redeem 100 points
 *   "a:+2" manual adjustment · "x" expire the whole balance
 */
interface CardDef {
  guest: string;
  history: string[];
  status?: "active" | "blocked" | "expired";
  /** Days from today; negative = already expired. */
  expiresInDays?: number;
  adminNotes?: string;
}

interface ProgramDef {
  venue: Venue;
  mode: "stamp" | "points";
  active: boolean;
  stampsRequired: number;
  pointsPerVisit: number;
  welcomeBonus: number;
  settings: Partial<typeof schema.loyaltyPrograms.$inferInsert>;
  cards: CardDef[];
  staffUser: string;
}

function seedProgram(ctx: Ctx, def: ProgramDef): string {
  const { clock, rows, manifest } = ctx;
  const { venue } = def;
  const programId = uid("loyalty-program", venue.key);
  const slug = programSlug(venue.def.name, venue.key);
  const createdAt = clock.at(-Math.min(venue.def.ageDays, 240), "10:00");

  rows.loyaltyPrograms.push({
    id: programId,
    restaurantId: venue.id,
    slug,
    active: def.active,
    mode: def.mode,
    stampsRequired: def.stampsRequired,
    pointsPerVisit: def.pointsPerVisit,
    welcomeBonus: def.welcomeBonus,
    cardSequence: def.cards.length,
    createdAt,
    updatedAt: createdAt,
    ...def.settings,
  });
  manifest.ids.push({
    group: "Loyalty",
    label: `${venue.key} · programme (${def.mode}, ${def.active ? "active" : "inactive"}, slug ${slug})`,
    id: programId,
  });

  def.cards.forEach((card, index) => {
    const guest = venue.guestByKey.get(card.guest);
    if (!guest) throw new Error(`${venue.key}: loyalty card for unknown guest ${card.guest}`);
    const cardId = uid("loyalty-card", venue.key, card.guest);
    const guestRow = rows.guests.find((g) => g.id === guest.id);

    // Completed visits of this guest become the earn events, newest last.
    const visits = rows.reservations
      .filter((r) => r.guestId === guest.id && r.status === "completed" && r.date < clock.today)
      .sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
    const seenDates = new Set<string>();
    const distinctVisits = visits.filter((r) => (seenDates.has(r.date) ? false : (seenDates.add(r.date), true)));

    // A redemption's note is the title of the reward, as the product writes it.
    const mainReward = def.settings.rewardTitle?.trim() || "Belohnung";
    const steps: { type: "earn" | "redeem" | "adjust" | "expire"; delta: number | "all"; note: string | null }[] = [];
    for (const token of card.history) {
      if (token.startsWith("e*")) {
        for (let i = 0; i < Number(token.slice(2)); i++) {
          steps.push({ type: "earn", delta: def.mode === "stamp" ? 1 : def.pointsPerVisit, note: null });
        }
      } else if (token === "r") {
        steps.push({ type: "redeem", delta: -def.stampsRequired, note: mainReward });
      } else if (token.startsWith("r:")) {
        steps.push({ type: "redeem", delta: -Number(token.slice(2)), note: mainReward });
      } else if (token.startsWith("a:")) {
        steps.push({ type: "adjust", delta: Number(token.slice(2)), note: "Kulanz: Besuch ohne Karte nachgetragen" });
      } else if (token === "x") {
        steps.push({ type: "expire", delta: "all", note: "Guthaben verfallen" });
      } else {
        throw new Error(`unknown loyalty history token ${token}`);
      }
    }

    const earnCount = steps.filter((st) => st.type === "earn").length;
    const linked = distinctVisits.slice(-earnCount);
    // Earn events without a matching visit happened before the first linked one.
    const unlinked = earnCount - linked.length;
    const anchor = linked.length > 0 ? clock.on(linked[0].date, "21:00") : clock.at(-6, "21:00");

    let balance = def.welcomeBonus;
    let redeemed = 0;
    let earnIndex = 0;
    let lastAt = new Date(anchor.getTime() - (unlinked + 1) * 6 * 86_400_000);
    const issuedAt = new Date(lastAt.getTime() - 86_400_000);

    steps.forEach((step, stepIndex) => {
      let at: Date;
      let reservationId: string | null = null;
      if (step.type === "earn") {
        if (earnIndex < unlinked) {
          at = new Date(anchor.getTime() - (unlinked - earnIndex) * 6 * 86_400_000);
        } else {
          const visit = linked[earnIndex - unlinked];
          at = new Date(clock.on(visit.date, visit.time).getTime() + (visit.durationMinutes ?? 90) * 60_000);
          reservationId = visit.id ?? null;
        }
        earnIndex += 1;
      } else {
        at = new Date(lastAt.getTime() + 10 * 60_000);
      }
      if (at <= lastAt) at = new Date(lastAt.getTime() + 60_000);
      lastAt = at;

      const delta = step.delta === "all" ? -balance : step.delta;
      balance += delta;
      if (balance < 0) throw new Error(`${venue.key}: loyalty history of ${card.guest} goes negative`);
      if (step.type === "redeem") redeemed += 1;

      rows.loyaltyTransactions.push({
        id: uid("loyalty-tx", venue.key, card.guest, String(stepIndex)),
        cardId,
        reservationId,
        userId: step.type === "expire" ? null : userId(def.staffUser),
        type: step.type,
        delta,
        note: step.note,
        createdAt: at,
      });
    });

    const expiresAt = card.expiresInDays === undefined ? null : clock.at(card.expiresInDays, "23:59");
    const cardNumber = `${slug}-${String(index + 1).padStart(4, "0")}-${fixedCrockford(`card:${venue.key}:${card.guest}`, 4)}`;
    const qrToken = fixedToken(`loyalty-qr:${venue.key}:${card.guest}`, 32);

    rows.loyaltyCards.push({
      id: cardId,
      programId,
      guestId: guest.id,
      // issueCard() links the card to a guest account with the same e-mail.
      accountId: guestRow?.accountId ?? null,
      cardNumber,
      qrToken,
      stampCount: def.mode === "stamp" ? balance : 0,
      pointsBalance: def.mode === "points" ? balance : 0,
      redeemedCount: redeemed,
      status: card.status ?? "active",
      appleSerialNumber: uid("apple-serial", venue.key, card.guest),
      adminNotes: card.adminNotes ?? null,
      issuedAt,
      lastUsedAt: steps.length > 0 ? lastAt : null,
      expiresAt,
      createdAt: issuedAt,
      updatedAt: steps.length > 0 ? lastAt : issuedAt,
    });

    const unit = def.mode === "stamp" ? `${balance}/${def.stampsRequired} stamps` : `${balance} points`;
    manifest.secrets.push({
      group: "Loyalty cards (QR token for POST /api/admin/loyalty/scan)",
      label: `${venue.key} · ${guestEmail(card.guest)} · ${cardNumber}`,
      value: qrToken,
      note: `${unit}, ${redeemed} redeemed, ${card.status ?? "active"}${guestRow?.accountId ? ", linked to the guest account" : ""}. Card id ${cardId}.`,
    });
  });

  return programId;
}

export function seedLoyalty(ctx: Ctx, venues: Map<string, Venue>) {
  const { clock, rows } = ctx;
  const muehle = venues.get("alte-muehle")!;
  const hafen = venues.get("hafenkueche")!;
  const fork = venues.get("green-fork")!;

  const muehleProgram = seedProgram(ctx, {
    venue: muehle,
    mode: "stamp",
    active: true,
    stampsRequired: 10,
    pointsPerVisit: 1,
    welcomeBonus: 1,
    staffUser: "muehleHost",
    settings: {
      rewardTitle: "Ein Hauptgericht gratis",
      rewardDescription: "Nach zehn Besuchen laden wir Sie auf ein Hauptgericht Ihrer Wahl ein.",
      terms: "Ein Stempel pro Besuch und Person. Nicht übertragbar, keine Barauszahlung.",
      expiryMonths: 24,
      earnMode: "manual",
      earnCooldownMinutes: 30,
      maxEarnPerDay: 1,
      rewardResetsProgress: true,
      signupPublic: true,
      signupRequirePhone: false,
      signupConsentText: "Ich bin einverstanden, dass meine Besuche für das Treueprogramm gespeichert werden.",
      signupWelcomeMessage: "Willkommen im Mühlenclub! Ihr erster Stempel ist schon drauf.",
      remindBeforeExpiryDays: 14,
      cardHeroMessage: "Zehn Besuche, ein Hauptgericht geschenkt",
      passExtraInfo: "Reservierungen unter alte-muehle.platzeo.de",
      unitNameSingular: "Mühlrad",
      unitNamePlural: "Mühlräder",
    },
    cards: [
      { guest: "anna.schmidt", history: ["e*9", "r", "e*7"] },
      { guest: "max.mustermann", history: ["e*9"] },
      { guest: "sophie.mueller", history: ["e*2"] },
      { guest: "thomas.schaefer", history: [] },
      { guest: "juergen.weissmueller", history: ["e*9", "r", "e*8", "a:+2", "r", "e*9"] },
      { guest: "bjoern.grosskreutz", history: ["e*3"], status: "blocked", adminNotes: "Gesperrt wegen wiederholter No-Shows." },
      { guest: "cagla.oeztuerk", history: ["e*5", "x"], status: "expired", expiresInDays: -20 },
      { guest: "marie.koehler", history: ["e*9", "r"] },
      { guest: "markup.probe", history: ["e*1"], adminNotes: "<b>Notiz</b> mit Markup & Sonderzeichen" },
      { guest: "maximilian.hohenlohe", history: ["e*4"] },
      { guest: "karl-theodor.lang", history: ["e*7"] },
      { guest: "lukas.weber", history: ["e*4"], expiresInDays: 10 },
    ],
  });

  const hafenProgram = seedProgram(ctx, {
    venue: hafen,
    mode: "points",
    active: true,
    stampsRequired: 10,
    pointsPerVisit: 10,
    welcomeBonus: 20,
    staffUser: "hafenHost",
    settings: {
      rewardTitle: "Dessert nach Wahl",
      rewardDescription: "100 Seemeilen = ein Dessert aufs Haus.",
      terms: "10 Seemeilen pro Besuch. Seemeilen verfallen nach 12 Monaten ohne Besuch.",
      pointsPerEuro: "1.00",
      minSpendCents: 1500,
      rewardPointsCost: 100,
      rewardResetsProgress: false,
      earnCooldownMinutes: 60,
      maxEarnPerDay: 2,
      inactivityMonths: 12,
      signupRequirePhone: true,
      signupRequireBirthday: true,
      birthdayBonus: 50,
      notifyOnEarn: true,
      primaryColor: "#e36414",
      passTextColor: "#ffffff",
      passBackInstagram: true,
      cardHeroMessage: "Moin! Sammel Seemeilen.",
      unitNameSingular: "Seemeile",
      unitNamePlural: "Seemeilen",
    },
    cards: [
      { guest: "anna.schmidt", history: ["e*8", "r:100", "e*4"] },
      { guest: "sophie.mueller", history: ["e*13"] },
      { guest: "thomas.schaefer", history: ["e*3"] },
      { guest: "juergen.weissmueller", history: ["e*23", "r:250"] },
      { guest: "cagla.oeztuerk", history: ["e*2", "a:+15"] },
      { guest: "zoe.oconnor", history: ["e*1"], status: "blocked", adminNotes: "Karte als verloren gemeldet." },
      { guest: "li.wu", history: [] },
      { guest: "lukas.weber", history: ["e*6"], expiresInDays: 5 },
    ],
  });

  // Inactive programme in the unrelated organisation: /loyalty must not offer signup.
  seedProgram(ctx, {
    venue: fork,
    mode: "stamp",
    active: false,
    stampsRequired: 8,
    pointsPerVisit: 1,
    welcomeBonus: 0,
    staffUser: "forkHost",
    settings: { rewardTitle: "A free dessert", signupPublic: false },
    cards: [],
  });

  const reward = (
    program: string,
    key: string,
    values: Partial<(typeof rows.loyaltyRewards)[number]> & { title: string },
    sortOrder: number,
  ) => {
    rows.loyaltyRewards.push({
      id: uid("loyalty-reward", program, key),
      programId: program,
      sortOrder,
      createdAt: clock.at(-200, "10:00"),
      updatedAt: clock.at(-200, "10:00"),
      ...values,
    });
  };

  reward(muehleProgram, "hauptgericht", { title: "Ein Hauptgericht gratis", description: "Gilt für alle Hauptgerichte der Abendkarte.", kind: "threshold", cost: 10, maxPerCard: 99 }, 0);
  reward(muehleProgram, "apfelstrudel", { title: "Hausgemachter Apfelstrudel", description: "Mit Vanillesoße.", kind: "threshold", cost: 5, maxPerCard: 99 }, 1);
  reward(muehleProgram, "coupon-10", { title: "10 % auf die nächste Rechnung", kind: "coupon", cost: 0, couponCode: "MUEHLE10", couponType: "percent", couponValue: 10, maxRedemptions: 100, maxPerCard: 1, validFrom: clock.at(-30, "00:00"), validUntil: clock.at(60, "23:59") }, 2);
  reward(muehleProgram, "coupon-expired", { title: "5 € Sommergutschein", description: "Aktion ist abgelaufen.", kind: "coupon", cost: 0, couponCode: "SOMMER5", couponType: "fixed_cents", couponValue: 500, validFrom: clock.at(-120, "00:00"), validUntil: clock.at(-30, "23:59") }, 3);
  reward(muehleProgram, "wein-paused", { title: "Flasche Hauswein (pausiert)", kind: "threshold", cost: 20, active: false }, 4);

  // Not "Dessert nach Wahl": that is the main reward, and two rewards of one
  // name stood under each other at the till (S2SS-04).
  reward(hafenProgram, "dessert", { title: "Fischbrötchen aufs Haus", kind: "points_cost", cost: 100, maxPerCard: 99 }, 0);
  reward(hafenProgram, "naturwein", { title: "Flasche Naturwein", description: "Aus der offenen Empfehlung des Hauses.", kind: "points_cost", cost: 250, maxPerCard: 99 }, 1);
  reward(hafenProgram, "coupon-5", { title: "5 € Rabatt", kind: "coupon", cost: 50, couponCode: "HAFEN5", couponType: "fixed_cents", couponValue: 500, maxPerCard: 3 }, 2);
  reward(hafenProgram, "auster", { title: "Eine Auster aufs Haus", kind: "coupon", cost: 0, couponCode: "AUSTER", couponType: "free_item", couponValue: 0, maxRedemptions: 50, validUntil: clock.at(14, "23:59") }, 3);
  reward(hafenProgram, "crew", { title: "Crew-Rabatt (intern)", description: "Nur für Mitarbeitende, deaktiviert.", kind: "coupon", cost: 0, couponCode: "CREW", couponType: "custom", couponValue: 0, active: false }, 4);

  // One Apple Wallet registration so the table is covered. The push token is
  // fake and APNs is not configured locally, so nothing is ever sent.
  rows.loyaltyAppleDeviceRegistrations.push({
    id: uid("apple-registration", "anna-muehle"),
    cardId: uid("loyalty-card", "alte-muehle", "anna.schmidt"),
    deviceLibraryIdentifier: `seed-device-${fixedHex("apple-device:anna", 16)}`,
    passTypeIdentifier: "pass.de.platzeo.loyalty.localtest",
    pushToken: `seed-not-a-real-token-${fixedHex("apple-push:anna", 16)}`,
    createdAt: clock.at(-50, "12:00"),
    updatedAt: clock.at(-50, "12:00"),
  });
}

// ─── Events ─────────────────────────────────────────────────────────

interface SignupDef {
  person: string;
  party: number;
  status?: "pending" | "confirmed" | "cancelled";
  notes?: string;
  account?: boolean;
}

interface EventDef {
  slug: string;
  title: string;
  description: string;
  /** Day offset from today, start and end as Berlin wall-clock times. */
  day: number;
  start: string;
  end: string;
  published?: boolean;
  signup?: { capacity?: number; closesDay?: number; priceCents?: number };
  block?: { wholeHouse?: boolean; tables?: string[] };
  imageUrl?: string;
  signups?: SignupDef[];
  note: string;
}

function seedEvents(ctx: Ctx, venue: Venue, defs: EventDef[]) {
  const { clock, rows, manifest } = ctx;
  for (const def of defs) {
    const id = uid("event", venue.key, def.slug);
    const createdAt = clock.at(Math.min(def.day, 0) - 20, "09:00");
    rows.events.push({
      id,
      restaurantId: venue.id,
      title: def.title,
      slug: def.slug,
      description: def.description,
      imageUrl: def.imageUrl ?? null,
      startsAt: clock.at(def.day, def.start),
      endsAt: clock.at(def.day, def.end),
      published: def.published ?? true,
      signupEnabled: !!def.signup,
      signupCapacity: def.signup?.capacity ?? null,
      signupClosesAt: def.signup?.closesDay === undefined ? null : clock.at(def.signup.closesDay, "18:00"),
      signupPriceCents: def.signup?.priceCents ?? null,
      blockEnabled: !!def.block,
      blockWholeHouse: def.block?.wholeHouse ?? false,
      blockedTableIds: (def.block?.tables ?? []).map((name) => {
        const t = venue.tableByName.get(name);
        if (!t) throw new Error(`${venue.key}: event ${def.slug} blocks unknown table ${name}`);
        return t.id;
      }),
      createdAt,
      updatedAt: createdAt,
    });
    manifest.ids.push({
      group: "Events",
      label: `${venue.key} · ${def.slug} (${clock.day(def.day)} ${def.start}–${def.end})`,
      id,
      note: def.note,
    });

    (def.signups ?? []).forEach((su, i) => {
      const person = PEOPLE.find((p) => p.key === su.person);
      if (!person) throw new Error(`event signup for unknown person ${su.person}`);
      const signedAt = new Date(clock.at(Math.min(def.day, 0) - 10, "12:00").getTime() + i * 3_600_000);
      rows.eventSignups.push({
        id: uid("event-signup", venue.key, def.slug, su.person),
        eventId: id,
        guestAccountId: su.account ? guestAccountId(su.person) : null,
        firstName: person.firstName,
        lastName: person.lastName,
        email: guestEmail(person.key),
        phone: person.phone ?? "",
        partySize: su.party,
        notes: su.notes ?? null,
        status: su.status ?? "confirmed",
        createdAt: signedAt,
        updatedAt: signedAt,
      });
    });
  }
}

export function seedAllEvents(ctx: Ctx, venues: Map<string, Venue>) {
  seedEvents(ctx, venues.get("alte-muehle")!, [
    {
      slug: "weinabend-rheingau",
      title: "Weinabend mit dem Weingut Müller-Thurgau & Söhne",
      description:
        "Fünf Gänge, sieben Weine. Winzer Jürgen Weißmüller stellt seinen neuen Jahrgang vor.\n\nBeginn 19 Uhr, Einlass ab 18:30 Uhr. Bitte geben Sie Unverträglichkeiten bei der Anmeldung an.",
      day: 9,
      start: "19:00",
      end: "23:00",
      imageUrl: "/photos/terrace-900.webp",
      signup: { capacity: 24, closesDay: 8, priceCents: 8900 },
      signups: [
        { person: "anna.schmidt", party: 2, account: true },
        { person: "sophie.mueller", party: 4, notes: "Eine Person trinkt keinen Alkohol." },
        { person: "maximilian.hohenlohe", party: 6, status: "pending", notes: "Bitte einen gemeinsamen Tisch." },
        { person: "bjoern.grosskreutz", party: 2, status: "cancelled" },
        { person: "markup.probe", party: 1, notes: "<b>Notiz</b> & Sonderzeichen" },
      ],
      note: "Published, signup open, 24 seats (13 taken by confirmed and pending signups), 89 € per person.",
    },
    {
      slug: "jazz-fruehschoppen",
      title: "Jazz-Frühschoppen im Wintergarten",
      description: "Das Trio Blaue Stunde spielt, dazu Weißwurst und Brezn. Eintritt frei.",
      day: 5,
      start: "11:00",
      end: "14:00",
      signup: {},
      block: { tables: ["W1", "W2", "W3", "W4"] },
      signups: [
        { person: "max.mustermann", party: 2, account: true },
        { person: "marie.koehler", party: 3 },
      ],
      note: "Published, free signup without capacity, blocks the four Wintergarten tables (W1–W4) for online booking during the event.",
    },
    {
      slug: "geschlossene-gesellschaft",
      title: "Geburtstagsüberraschungsfeier – geschlossene Gesellschaft",
      description: "An diesem Abend ist das gesamte Gasthaus für eine private Feier reserviert.",
      day: 16,
      start: "17:00",
      end: "23:59",
      block: { wholeHouse: true },
      note: "Published, blocks the whole house: no online slots in the evening of that day.",
    },
    {
      slug: "kochkurs-maultaschen",
      title: "Kochkurs: Maultaschen wie bei Oma",
      description: "Kleine Runde in der Mühlenküche. Nur sechs Plätze.",
      day: 12,
      start: "15:00",
      end: "18:00",
      signup: { capacity: 6, priceCents: 6500 },
      signups: [
        { person: "lukas.weber", party: 2 },
        { person: "emma.fischer", party: 2 },
        { person: "paul.wagner", party: 2 },
      ],
      note: "Published and fully booked (6 of 6 seats).",
    },
    {
      slug: "martinsgans-vorbestellung",
      title: "Martinsgans-Essen",
      description: "Anmeldung war nur bis vorgestern möglich.",
      day: 3,
      start: "18:00",
      end: "22:00",
      signup: { capacity: 40, closesDay: -2 },
      signups: [{ person: "thomas.schaefer", party: 4 }],
      note: "Published, signup deadline has passed.",
    },
    {
      slug: "silvester-entwurf",
      title: "Silvestermenü (Entwurf)",
      description: "Noch nicht veröffentlicht.",
      day: 30,
      start: "18:30",
      end: "23:59",
      published: false,
      signup: { capacity: 60, priceCents: 12900 },
      note: "Draft (not published). Must not show on the booking page.",
    },
    {
      slug: "sommerfest",
      title: "Sommerfest am Mainufer",
      description: "Mit Livemusik und Grill auf der Terrasse.",
      day: -30,
      start: "15:00",
      end: "22:00",
      signup: { capacity: 80 },
      signups: [
        { person: "anna.schmidt", party: 3, account: true },
        { person: "felix.hoffmann", party: 2 },
        { person: "lena.schulz", party: 5 },
        { person: "jonas.koch", party: 2, status: "cancelled" },
      ],
      note: "Past event with signups.",
    },
  ]);

  seedEvents(ctx, venues.get("hafenkueche")!, [
    {
      slug: "austern-riesling",
      title: "Austern & Riesling",
      description: "Sechs Austernsorten, sechs Rieslinge. Begrenzt auf 20 Gäste.",
      day: 6,
      start: "18:00",
      end: "22:00",
      signup: { capacity: 20, closesDay: 5, priceCents: 6900 },
      signups: [
        { person: "anna.schmidt", party: 2, account: true },
        { person: "cagla.oeztuerk", party: 2, status: "pending" },
      ],
      note: "Published, signup open, 69 € per person.",
    },
    {
      slug: "hafengeburtstag",
      title: "Hafengeburtstag – geschlossene Gesellschaft",
      description: "Privatveranstaltung, kein regulärer Betrieb.",
      day: 13,
      start: "16:00",
      end: "23:59",
      block: { wholeHouse: true },
      note: "Published, blocks the whole house.",
    },
  ]);

  seedEvents(ctx, venues.get("green-fork")!, [
    {
      slug: "supper-club-autumn",
      title: "Supper Club: Autumn Harvest",
      description: "Six courses around pumpkin, chestnut and quince. One long table, 14 seats.",
      day: 8,
      start: "19:00",
      end: "22:30",
      signup: { capacity: 14, priceCents: 7500 },
      block: { tables: ["Long Table"] },
      signups: [{ person: "zoe.oconnor", party: 2, account: true }],
      note: "English tenant: published, signup open, blocks the private room table.",
    },
  ]);
}

// ─── Resources (Kegelbahn, Billard …) ───────────────────────────────

interface ResourceDef {
  key: string;
  name: string;
  description?: string;
  category: string | null;
  quantity?: number;
  maxParty?: number;
  minDuration?: number;
  maxDuration?: number;
  interval?: number;
  buffer?: number;
  priceMode: ResourcePriceMode;
  priceCents?: number;
  confirmationMode?: "instant" | "request";
  online?: boolean;
  active?: boolean;
  /** Own opening hours instead of the restaurant's shifts: [days, start, end]. */
  hours?: [number[], string, string][];
  pos?: [number, number, number, number];
}

interface ResourceBookingDef {
  key: string;
  resource: string;
  day: number;
  start: string;
  hours: number;
  party: number;
  guest: string;
  status: "pending" | "confirmed" | "cancelled" | "completed" | "no_show";
  source?: "online" | "phone" | "walkin";
  linked?: string;
  notes?: string;
  manageLink?: string;
}

function seedResources(
  ctx: Ctx,
  venue: Venue,
  categories: { slug: string; name: string; description?: string; icon?: string; active?: boolean }[],
  resources: ResourceDef[],
  blocks: { resource: string; day: number; start: string; end: string; reason: string }[],
  bookings: ResourceBookingDef[],
) {
  const { clock, rows, manifest } = ctx;
  const createdAt = clock.at(-Math.min(venue.def.ageDays, 150), "10:00");
  const byKey = new Map<string, ResourceDef>();

  categories.forEach((c, i) => {
    rows.resourceCategories.push({
      id: uid("resource-category", venue.key, c.slug),
      restaurantId: venue.id,
      name: c.name,
      slug: c.slug,
      description: c.description ?? "",
      icon: c.icon ?? "Gamepad2",
      sortOrder: i,
      isActive: c.active ?? true,
      createdAt,
      updatedAt: createdAt,
    });
  });

  resources.forEach((r, i) => {
    byKey.set(r.key, r);
    const id = uid("resource", venue.key, r.key);
    rows.resources.push({
      id,
      restaurantId: venue.id,
      categoryId: r.category ? uid("resource-category", venue.key, r.category) : null,
      name: r.name,
      description: r.description ?? "",
      quantity: r.quantity ?? 1,
      maxPartySize: r.maxParty ?? 4,
      minDurationMinutes: r.minDuration ?? 60,
      maxDurationMinutes: r.maxDuration ?? 180,
      slotIntervalMinutes: r.interval ?? 30,
      bufferMinutes: r.buffer ?? 0,
      priceMode: r.priceMode,
      priceCents: r.priceCents ?? 0,
      confirmationMode: r.confirmationMode ?? "instant",
      isOnlineBookable: r.online ?? true,
      isActive: r.active ?? true,
      useRestaurantHours: !r.hours,
      sortOrder: i,
      posX: r.pos ? r.pos[0] : null,
      posY: r.pos ? r.pos[1] : null,
      floorWidth: r.pos ? r.pos[2] : null,
      floorHeight: r.pos ? r.pos[3] : null,
      createdAt,
      updatedAt: createdAt,
    });
    manifest.ids.push({ group: "Resources", label: `${venue.key} · ${r.name}`, id });

    for (const [days, start, end] of r.hours ?? []) {
      for (const dow of days) {
        rows.resourceOpeningHours.push({
          id: uid("resource-hours", venue.key, r.key, String(dow), start),
          resourceId: id,
          dayOfWeek: dow,
          startTime: start,
          endTime: end,
          createdAt,
        });
      }
    }
  });

  for (const b of blocks) {
    rows.resourceBlocks.push({
      id: uid("resource-block", venue.key, b.resource, String(b.day)),
      resourceId: uid("resource", venue.key, b.resource),
      startsAt: clock.at(b.day, b.start),
      endsAt: clock.at(b.day, b.end),
      reason: b.reason,
      createdAt,
    });
  }

  for (const b of bookings) {
    const resource = byKey.get(b.resource);
    if (!resource) throw new Error(`${venue.key}: booking for unknown resource ${b.resource}`);
    const guest = venue.guestByKey.get(b.guest);
    if (!guest) throw new Error(`${venue.key}: resource booking for unknown guest ${b.guest}`);
    const id = uid("resource-booking", venue.key, b.key);
    const startsAt = clock.at(b.day, b.start);
    const bookedAt = new Date(Math.min(startsAt.getTime(), clock.now.getTime()) - 3 * 86_400_000);
    rows.resourceBookings.push({
      id,
      restaurantId: venue.id,
      resourceId: uid("resource", venue.key, b.resource),
      guestId: guest.id,
      linkedReservationId: b.linked ? (venue.reservationIds.get(b.linked) ?? null) : null,
      startsAt,
      endsAt: new Date(startsAt.getTime() + b.hours * 3_600_000),
      partySize: b.party,
      status: b.status,
      priceCents: computeResourcePriceCents({
        priceMode: resource.priceMode,
        priceCents: resource.priceCents ?? 0,
        durationMinutes: b.hours * 60,
        partySize: b.party,
      }),
      notes: b.notes ?? null,
      source: b.source ?? "online",
      createdAt: bookedAt,
      updatedAt: bookedAt,
    });
    if (b.linked && !venue.reservationIds.has(b.linked)) {
      throw new Error(`${venue.key}: resource booking ${b.key} links unknown reservation ${b.linked}`);
    }
    if ((b.source ?? "online") === "online") {
      const plain = fixedToken(`resource-manage:${venue.key}:${b.key}`, 32);
      rows.resourceBookingManageTokens.push({
        id: uid("resource-manage-token", venue.key, b.key),
        bookingId: id,
        token: hashToken(plain),
        createdAt: bookedAt,
      });
      if (b.manageLink) {
        manifest.secrets.push({
          group: "Resource booking manage tokens (resource_booking_manage_tokens)",
          label: `${venue.key} · ${b.key}`,
          value: plain,
          note: `${b.manageLink} Booking ${id}.`,
        });
      }
    }
  }
}

export function seedAllResources(ctx: Ctx, venues: Map<string, Venue>) {
  seedResources(
    ctx,
    venues.get("alte-muehle")!,
    [
      { slug: "kegelbahn", name: "Kegelbahn", description: "Zwei Bundeskegelbahnen im Gewölbekeller.", icon: "Trophy" },
      { slug: "raeume", name: "Räume", description: "Für Tagungen und Feiern.", icon: "DoorOpen" },
      { slug: "sommerangebote", name: "Sommerangebote", description: "Nur von Mai bis September.", active: false },
    ],
    [
      { key: "kegelbahn", name: "Kegelbahn", description: "Inklusive Leihschuhe. Bahn 1 und 2.", category: "kegelbahn", quantity: 2, maxParty: 10, minDuration: 60, maxDuration: 180, interval: 30, buffer: 15, priceMode: "per_hour", priceCents: 1800, pos: [52, 44, 20, 5] },
      { key: "tagungsraum", name: "Mühlenstube als Tagungsraum", description: "Beamer, Flipchart und Kaffeepauschale. Buchung nur auf Anfrage.", category: "raeume", maxParty: 16, minDuration: 240, maxDuration: 480, interval: 60, priceMode: "per_booking", priceCents: 15000, confirmationMode: "request", hours: [[[0, 1, 2, 3, 4], "09:00", "17:00"]] },
      { key: "boule", name: "Boule-Bahn", description: "Kugeln gibt es an der Theke.", category: "sommerangebote", maxParty: 8, priceMode: "per_person", priceCents: 300, active: false },
    ],
    [
      { resource: "kegelbahn", day: 8, start: "00:00", end: "23:59", reason: "Wartung der Kegelstellautomaten" },
      { resource: "kegelbahn", day: -12, start: "17:00", end: "23:00", reason: "Vereinsmeisterschaft KC Gut Holz" },
    ],
    [
      { key: "kegeln-today", resource: "kegelbahn", day: 0, start: "20:00", hours: 2, party: 6, guest: "sophie.mueller", status: "confirmed", source: "phone", linked: "today-dinner-company", notes: "Im Anschluss an das Geschäftsessen." },
      { key: "kegeln-tomorrow", resource: "kegelbahn", day: 1, start: "19:00", hours: 2, party: 8, guest: "anna.schmidt", status: "confirmed", linked: "tomorrow-confirmed", manageLink: "Confirmed Kegelbahn booking tomorrow 19:00–21:00, linked to her table reservation." },
      { key: "kegeln-tomorrow-2", resource: "kegelbahn", day: 1, start: "19:00", hours: 2, party: 5, guest: "max.mustermann", status: "confirmed", notes: "Zweite Bahn zur selben Zeit: damit sind beide Bahnen belegt." },
      { key: "kegeln-cancelled", resource: "kegelbahn", day: 3, start: "18:00", hours: 1, party: 4, guest: "thomas.schaefer", status: "cancelled" },
      { key: "kegeln-completed", resource: "kegelbahn", day: -7, start: "19:00", hours: 3, party: 9, guest: "juergen.weissmueller", status: "completed" },
      { key: "kegeln-noshow", resource: "kegelbahn", day: -14, start: "20:00", hours: 1, party: 4, guest: "bjoern.grosskreutz", status: "no_show" },
      { key: "tagung-request", resource: "tagungsraum", day: 6, start: "09:00", hours: 8, party: 12, guest: "karl-theodor.lang", status: "pending", notes: "Ganztägiger Workshop, bitte Mittagstisch für 12 Personen einplanen.", manageLink: "Pending request for the meeting room." },
    ],
  );

  seedResources(
    ctx,
    venues.get("hafenkueche")!,
    [
      { slug: "billard", name: "Billard", icon: "CircleDot" },
      { slug: "dart", name: "Dart", icon: "Target" },
    ],
    [
      { key: "billard", name: "Billardtisch", description: "Drei Pooltische im hinteren Barbereich.", category: "billard", quantity: 3, maxParty: 6, minDuration: 60, maxDuration: 240, interval: 30, priceMode: "per_hour", priceCents: 1200, pos: [62, 28, 12, 7] },
      { key: "dart", name: "Dartscheibe", description: "Steeldart, Pfeile an der Bar.", category: "dart", quantity: 2, maxParty: 4, minDuration: 30, maxDuration: 120, interval: 30, priceMode: "free" },
      // No category and own hours that run past midnight on Friday and Saturday.
      { key: "kicker", name: "Tischkicker", category: null, maxParty: 4, minDuration: 30, maxDuration: 90, interval: 30, priceMode: "per_person", priceCents: 200, hours: [[[0, 1, 2, 3, 6], "17:00", "23:00"], [[4, 5], "17:00", "25:00"]] },
    ],
    [{ resource: "billard", day: 4, start: "17:00", end: "20:00", reason: "Tisch 2 wird neu bezogen" }],
    [
      { key: "billard-today", resource: "billard", day: 0, start: "20:00", hours: 2, party: 4, guest: "anna.schmidt", status: "confirmed", linked: "now-arriving" },
      { key: "billard-tomorrow", resource: "billard", day: 1, start: "21:00", hours: 1, party: 2, guest: "sophie.mueller", status: "pending" },
      { key: "dart-completed", resource: "dart", day: -3, start: "19:00", hours: 1, party: 3, guest: "thomas.schaefer", status: "completed", source: "walkin" },
      { key: "kicker-cancelled", resource: "kicker", day: 2, start: "18:00", hours: 1, party: 4, guest: "li.wu", status: "cancelled" },
    ],
  );
}

// ─── Webhooks ───────────────────────────────────────────────────────

export const WEBHOOK_TARGET = "http://127.0.0.1:3999/hook";

export function seedWebhooks(ctx: Ctx) {
  const { clock, rows, manifest } = ctx;
  const hooks: {
    label: string;
    restaurant: string;
    name: string;
    url: string;
    events: string[];
    active?: boolean;
    extra?: Partial<(typeof rows.webhooks)[number]>;
    note: string;
  }[] = [
    {
      label: "muehle-all",
      restaurant: "alte-muehle",
      name: "Lokaler Empfänger (alle Events)",
      url: WEBHOOK_TARGET,
      events: [...WEBHOOK_EVENTS],
      extra: { description: "Empfängt jedes Event im Standardformat.", successCount: 3, failureCount: 5, lastStatusCode: 500, lastError: "HTTP 500" },
      note: "Every event, standard payload, POST, retries on.",
    },
    {
      label: "muehle-raw",
      restaurant: "alte-muehle",
      name: "Kassensystem (roh, PUT)",
      url: `${WEBHOOK_TARGET}/raw`,
      events: ["reservation.created", "reservation.cancelled"],
      extra: { method: "PUT", payloadTemplate: "raw", retryEnabled: false, maxRetries: 0, timeoutMs: 3000, headers: { "X-Kasse-Token": "local-test", "X-Filiale": "alte-muehle" } },
      note: "Raw payload, PUT, custom headers, no retries, 3 s timeout.",
    },
    {
      label: "muehle-inactive",
      restaurant: "alte-muehle",
      name: "Newsletter-Tool (deaktiviert)",
      url: `${WEBHOOK_TARGET}/newsletter`,
      events: ["guest.created", "guest.updated"],
      active: false,
      note: "Inactive: must never be called.",
    },
    {
      label: "hafen-loyalty",
      restaurant: "hafenkueche",
      name: "Treuepunkte an CRM",
      url: `${WEBHOOK_TARGET}/hafen`,
      events: ["loyalty.card.created", "loyalty.stamp.added", "loyalty.reward.redeemed", "reservation.confirmed"],
      note: "Loyalty events of hafenkueche.",
    },
    {
      label: "fork-all",
      restaurant: "green-fork",
      name: "Zapier catch hook",
      url: `${WEBHOOK_TARGET}/green-fork`,
      events: ["reservation.created", "reservation.cancelled"],
      note: "Webhook in the unrelated organisation (cross-tenant tests).",
    },
  ];

  for (const h of hooks) {
    const id = uid("webhook", h.label);
    // Same shape as generateWebhookSecret(): "whsec_" + 24 random bytes as hex.
    const secret = `whsec_${fixedHex(`webhook-secret:${h.label}`, 24)}`;
    const createdAt = clock.at(-90, "13:00");
    rows.webhooks.push({
      id,
      restaurantId: restaurantId(h.restaurant),
      name: h.name,
      url: h.url,
      secret,
      events: h.events,
      active: h.active ?? true,
      createdAt,
      updatedAt: createdAt,
      ...h.extra,
    });
    manifest.secrets.push({
      group: "Webhooks (signing secrets)",
      label: `${h.restaurant} · ${h.name} → ${h.url}`,
      value: secret,
      note: `${h.note} Webhook id ${id}.`,
    });
  }

  // Delivery log of the first hook: successes, a retried failure and the
  // "blocked destination" result every loopback URL gets (see findings).
  const hookId = uid("webhook", "muehle-all");
  const body = (event: string) =>
    JSON.stringify({ id: uid("delivery-body", event), event, timestamp: 0, restaurantId: restaurantId("alte-muehle"), data: { seeded: true } });
  const deliveries: { event: string; minutesAgo: number; status: number | null; success: boolean; attempt: number; ms: number; response?: string; error?: string }[] = [
    { event: "reservation.created", minutesAgo: 3 * 24 * 60, status: 200, success: true, attempt: 1, ms: 84, response: '{"ok":true}' },
    { event: "reservation.confirmed", minutesAgo: 3 * 24 * 60 - 1, status: 200, success: true, attempt: 1, ms: 61, response: '{"ok":true}' },
    { event: "guest.created", minutesAgo: 2 * 24 * 60, status: 204, success: true, attempt: 1, ms: 47 },
    { event: "reservation.cancelled", minutesAgo: 26 * 60, status: 500, success: false, attempt: 1, ms: 120, response: "Internal Server Error", error: "HTTP 500" },
    { event: "reservation.cancelled", minutesAgo: 26 * 60 - 1, status: 500, success: false, attempt: 2, ms: 133, response: "Internal Server Error", error: "HTTP 500" },
    { event: "reservation.cancelled", minutesAgo: 26 * 60 - 2, status: 500, success: false, attempt: 3, ms: 118, response: "Internal Server Error", error: "HTTP 500" },
    { event: "loyalty.stamp.added", minutesAgo: 20 * 60, status: null, success: false, attempt: 1, ms: 10000, error: "This operation was aborted" },
    { event: "reservation.seated", minutesAgo: 6 * 60, status: null, success: false, attempt: 1, ms: 0, error: "private_ip" },
  ];
  deliveries.forEach((d, i) => {
    rows.webhookDeliveries.push({
      id: uid("webhook-delivery", "muehle-all", String(i)),
      webhookId: hookId,
      event: d.event,
      statusCode: d.status,
      success: d.success,
      attempt: d.attempt,
      durationMs: d.ms,
      requestBody: body(d.event),
      responseBody: d.response ?? null,
      error: d.error ?? null,
      createdAt: clock.minutesAgo(d.minutesAgo),
    });
  });
  const hookRow = rows.webhooks.find((w) => w.id === hookId);
  if (hookRow) hookRow.lastTriggeredAt = clock.minutesAgo(6 * 60);
}

// ─── Funnel tracking (booking_events) ───────────────────────────────

const REFERRERS = [null, null, "https://www.google.com/", "https://www.instagram.com/", "https://maps.google.com/", "https://alte-muehle.test/"];
const USER_AGENTS = [
  "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Safari/605.1.15",
];

/** Simulated booking-page sessions with realistic drop-off at every step. */
export function seedBookingEvents(ctx: Ctx, venue: Venue, sessions: number) {
  const { clock, rows } = ctx;
  const rand = rng(`booking-events:${venue.key}`);

  for (let s = 0; s < sessions; s++) {
    const sessionId = fixedHex(`booking-session:${venue.key}:${s}`, 16);
    const startedAt = new Date(clock.now.getTime() - Math.floor(rand() * 30 * 24 * 60) * 60_000 - 60_000);
    const referrer = pick(rand, REFERRERS);
    const userAgent = pick(rand, USER_AGENTS);
    const partySize = 1 + Math.floor(rand() * 6);
    const bookingDate = clock.day(1 + Math.floor(rand() * 20));
    const bookingTime = toTime(17 * 60 + Math.floor(rand() * 9) * 30);
    let seconds = 0;

    const emit = (event: (typeof rows.bookingEvents)[number]["event"], extra: Partial<(typeof rows.bookingEvents)[number]> = {}) => {
      seconds += 4 + Math.floor(rand() * 25);
      rows.bookingEvents.push({
        id: uid("booking-event", venue.key, String(s), event, String(seconds)),
        restaurantId: venue.id,
        sessionId,
        event,
        referrer: event === "view" ? referrer : null,
        userAgent,
        createdAt: new Date(startedAt.getTime() + seconds * 1000),
        ...extra,
      });
    };

    emit("view");
    emit("step_changed", { step: "datetime" });
    if (rand() > 0.72) continue;
    emit("party_size_selected", { partySize });
    if (rand() > 0.8) continue;
    emit("date_selected", { bookingDate, partySize });
    if (rand() > 0.82) continue;
    emit("time_selected", { bookingDate, bookingTime, partySize });
    if (rand() > 0.85) continue;
    emit("step_changed", { step: "guest" });
    if (rand() > 0.8) continue;
    emit("step_changed", { step: "confirm" });
    emit("submit_started", { bookingDate, bookingTime, partySize });
    if (rand() > 0.12) {
      emit("submit_succeeded", { bookingDate, bookingTime, partySize, meta: { status: "confirmed", verificationRequired: false } });
    } else {
      emit("submit_failed", { bookingDate, bookingTime, partySize, meta: { error: "NO_TABLES_AVAILABLE" } });
    }
  }
}

// ─── Stripe event log ───────────────────────────────────────────────

export function seedStripeEvents(ctx: Ctx) {
  const { clock, rows, manifest } = ctx;
  // Only the idempotency log of /api/billing/webhook. No Stripe call is
  // involved; the ids are made up and never existed at Stripe.
  const events: [string, string, number][] = [
    ["evt_seed_checkout_completed_alte_muehle", "checkout.session.completed", -400],
    ["evt_seed_invoice_paid_alte_muehle", "invoice.paid", -30],
    ["evt_seed_subscription_updated_hafenkueche", "customer.subscription.updated", -12],
    ["evt_seed_subscription_deleted_grillhaus", "customer.subscription.deleted", -9],
  ];
  for (const [id, type, day] of events) {
    rows.stripeEvents.push({ id, type, receivedAt: clock.at(day, "04:12") });
  }
  manifest.facts.push({
    group: "Stripe (fixtures only)",
    text:
      "stripe_events holds four made-up event ids (evt_seed_…). Replaying a fixture with one of these ids must be ignored as a duplicate. " +
      "Restaurants with a subscription carry made-up ids of the form cus_seed_<slug> / sub_seed_<slug> on the restaurants row; grillhaus-feuerstelle has a customer but no subscription. None of these exist at Stripe.",
  });
}

// ─── Subscription state: the one place to fill in ───────────────────

export interface IntendedBilling {
  /** Organisation key (ORGS in world.ts). The organisation is the billing entity. */
  org: string;
  plan: Plan;
  /** trialing | active | past_due | paused | cancelled, in the words of the pricing page. */
  state: string;
  /** Online reservations created this calendar month; null where nobody counted. */
  countedThisMonth: number | null;
  /** Monthly quota of the plan; null = unlimited. */
  monthlyQuota: number | null;
  /** Purchased packs (50 reservations each, never expire). */
  packsPurchased: number;
  /** Pack credits that should remain after this month's overage. */
  packCreditsLeft: number;
  loyaltyAddon: boolean;
  note: string;
}

/**
 * The subscription state each organisation is MEANT to be in. The seed
 * creates the restaurants, trial dates and reservations that justify it, but
 * writes no billing columns itself (see seedSubscriptionExtras).
 */
export const INTENDED_BILLING: IntendedBilling[] = [
  { org: "kette", plan: "kette", state: "active", countedThisMonth: null, monthlyQuota: null, packsPurchased: 0, packCreditsLeft: 0, loyaltyAddon: true, note: "Unlimited plan, three restaurants, loyalty add-on (alte-muehle runs an active stamp programme)." },
  { org: "pro", plan: "pro", state: "active", countedThisMonth: null, monthlyQuota: 200, packsPurchased: 0, packCreditsLeft: 0, loyaltyAddon: true, note: "Well below 200. Loyalty add-on (hafenkueche runs an active points programme). grillhaus-feuerstelle in this organisation is suspended by the platform." },
  { org: "starter", plan: "starter", state: "active", countedThisMonth: 50, monthlyQuota: 50, packsPurchased: 0, packCreditsLeft: 0, loyaltyAddon: false, note: "cafe-morgenrot: exactly at the quota with no pack. The next online booking is the first one over." },
  { org: "eiscafe", plan: "starter", state: "active", countedThisMonth: 62, monthlyQuota: 50, packsPurchased: 1, packCreditsLeft: 38, loyaltyAddon: false, note: "eiscafe-venezia: 12 over the quota, covered by one pack of 50, 38 credits left." },
  { org: "other", plan: "pro", state: "active", countedThisMonth: null, monthlyQuota: 200, packsPurchased: 0, packCreditsLeft: 0, loyaltyAddon: false, note: "green-fork has a loyalty programme row (inactive) but no add-on: the case for gating tests." },
  { org: "bistro", plan: "starter", state: "trialing, ends tomorrow 12:00", countedThisMonth: null, monthlyQuota: 50, packsPurchased: 0, packCreditsLeft: 0, loyaltyAddon: false, note: "bistro-morgenstund: restaurants.trial_ends_at is tomorrow 12:00 Berlin." },
  { org: "vesuvio", plan: "starter", state: "trial ended three days ago, no subscription", countedThisMonth: null, monthlyQuota: 50, packsPurchased: 0, packCreditsLeft: 0, loyaltyAddon: false, note: "pizzeria-vesuvio: restaurants.trial_ends_at is three days ago 09:00 Berlin." },
  { org: "empty", plan: "starter", state: "no restaurants", countedThisMonth: null, monthlyQuota: 50, packsPurchased: 0, packCreditsLeft: 0, loyaltyAddon: false, note: "Organisation without restaurants or users." },
];

/**
 * TODO(subscriptions): the one function to fill in for billing state.
 *
 * When this seed was written the billing schema (organisation billing
 * columns, billing_periods, reservation_usage, credit_ledger …) was still
 * being built, so nothing here writes to it: after a seed every organisation
 * sits on the column defaults of the billing migration. INTENDED_BILLING
 * above is the target state per organisation; the reservation rows that
 * justify the quota numbers are already seeded (seedQuotaMonth in
 * bookings.ts: date and created_at inside the current month, source online,
 * not cancelled). Push rows into ctx.rows here (add new tables to TABLES in
 * context.ts) and set the organisation columns on ctx.rows.organisations.
 */
export function seedSubscriptionExtras(ctx: Ctx) {
  ctx.manifest.gaps.push(
    "Subscription state per organisation (trialing, active, past due, paused, cancelled, current period end): not written by the seed.",
    "Monthly reservation counter: not written. cafe-morgenrot has exactly 50 and eiscafe-venezia 62 online reservations created in the current month.",
    "Reservation packs and pack credits: not written. The organisation of eiscafe-venezia is meant to own one pack (50 credits, 38 left).",
    "Loyalty add-on: not written. The organisations of alte-muehle and hafenkueche are meant to have it; the one of green-fork is meant not to have it although a programme row exists.",
    "restaurants.status still carries trial for bistro-morgenstund and pizzeria-vesuvio together with restaurants.trial_ends_at, which is what the code on this branch read when the seed was written.",
  );
  for (const b of INTENDED_BILLING) {
    ctx.manifest.facts.push({
      group: "Intended subscription state per organisation (not written to the database)",
      text: `${b.org} (${b.plan}): ${b.state}; counted this month ${b.countedThisMonth ?? "n/a"}, quota ${b.monthlyQuota ?? "unlimited"}, packs ${b.packsPurchased}, pack credits left ${b.packCreditsLeft}, loyalty add-on ${b.loyaltyAddon ? "yes" : "no"}. ${b.note}`,
    });
  }
}
