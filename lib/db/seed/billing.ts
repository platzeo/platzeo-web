import type { Ctx } from "./context";
import { uid } from "./util";
import { STAFF_PASSWORD, orgId, restaurantId, userId } from "./world";
// Relative import and a module without imports of its own, like the rest of
// the seed: it runs through tsx outside Next.
import { PLANS, RESERVATION_PACK, type PlanId } from "../../billing/plans";

/**
 * Billing state of the test world: every organisation gets the subscription
 * state the pricing model can put it in, with the usage counters, usage rows
 * and pack-credit ledger that belong to it.
 *
 * Runs after buildWorld(). Pure like the rest of the seed: it only changes
 * ctx.rows and ctx.manifest.
 *
 * - The organisations of world.ts get their billing columns, and the
 *   legacy `restaurants.status = 'trial'` becomes `active` (the trial lives
 *   on the organisation since migration 0042).
 * - Seven more organisations cover the states the base world has no
 *   restaurant for: past due, cancelled to the period end, cancelled,
 *   exempt, in grace, over the restaurant limit, downgrade pending.
 * - Usage is derived from the reservations: every online reservation created
 *   in the current Berlin month gets a `reservation_usage` row in creation
 *   order (plan, then pack credits, then grace), and the counters and the
 *   ledger are the sums of those rows.
 */

type OrgRow = Ctx["rows"]["organisations"][number];

const DAY_MS = 86_400_000;

interface NewOrg {
  key: string;
  name: string;
  plan: PlanId;
  ageDays: number;
  owner: { key: string; email: string; firstName: string; lastName: string; note: string };
  restaurants: { key: string; name: string; phone: string; special: string; overPlanLimit?: boolean; onlineThisMonth?: number }[];
}

const NEW_ORGS: NewOrg[] = [
  {
    key: "pastdue",
    name: "Trattoria Da Enzo",
    plan: "starter",
    ageDays: 190,
    owner: { key: "enzoOwner", email: "inhaber@trattoria-da-enzo.test", firstName: "Enzo", lastName: "Ricci", note: "Owner whose renewal failed five days ago (past due): full service, payment banner, pause announced." },
    restaurants: [{ key: "trattoria-da-enzo", name: "Trattoria Da Enzo", phone: "+49 89 5550110", special: "Past due since five days ago. Online booking still open; it pauses on day 14. Loyalty add-on ended 20 days ago (rewards still redeemable).", onlineThisMonth: 6 }],
  },
  {
    key: "kuendigung",
    name: "Weinbar Feierabend GmbH",
    plan: "pro",
    ageDays: 240,
    owner: { key: "feierabendOwner", email: "inhaberin@weinbar-feierabend.test", firstName: "Franziska", lastName: "Abendroth", note: "Owner who cancelled: the subscription runs to the period end in nine days, full service until then." },
    restaurants: [{ key: "weinbar-feierabend", name: "Weinbar Feierabend", phone: "+49 221 5550111", special: "Subscription cancelled to the period end (nine days from seeding). Online booking open until then.", onlineThisMonth: 8 }],
  },
  {
    key: "gekuendigt",
    name: "Imbiss Zur Post",
    plan: "starter",
    ageDays: 310,
    owner: { key: "postOwner", email: "inhaber@imbiss-zur-post.test", firstName: "Dieter", lastName: "Postler", note: "Owner whose subscription ended ten days ago: booking page paused, admin readable, staff can no longer enter reservations, 20 pack credits kept." },
    restaurants: [{ key: "imbiss-zur-post", name: "Imbiss Zur Post", phone: "+49 511 5550112", special: "Subscription ended ten days ago. Booking page shows the panel with the phone number; the seven days for staff entries are over. 20 pack credits survive." }],
  },
  {
    key: "beta",
    name: "Landgasthof Zur Linde",
    plan: "starter",
    ageDays: 400,
    owner: { key: "lindeOwner", email: "inhaberin@landgasthof-linde.test", firstName: "Lieselotte", lastName: "Lindner", note: "Owner of a billing-exempt beta account: no charge, no quota, never paused, loyalty included." },
    restaurants: [{ key: "landgasthof-linde", name: "Landgasthof Zur Linde", phone: "+49 8031 5550113", special: "Billing-exempt (beta tester, decision B15) and founding partner. No subscription, trial date long past, booking open, no quota.", onlineThisMonth: 70 }],
  },
  {
    key: "kulanz",
    name: "Brauhaus am Markt",
    plan: "starter",
    ageDays: 280,
    owner: { key: "brauhausOwner", email: "inhaber@brauhaus-am-markt.test", firstName: "Konrad", lastName: "Hopfner", note: "Owner of the starter restaurant that is in grace: 54 online reservations this month, no pack." },
    restaurants: [{ key: "brauhaus-am-markt", name: "Brauhaus am Markt", phone: "+49 911 5550114", special: "Starter plan in grace: 50 of 50 used plus 4 of the 10 free grace reservations, no pack credits. Six more online bookings, then the page closes for the month.", onlineThisMonth: 54 }],
  },
  {
    key: "limit",
    name: "Zwei Stuben GmbH",
    plan: "starter",
    ageDays: 330,
    owner: { key: "stubenOwner", email: "inhaber@zwei-stuben.test", firstName: "Sebastian", lastName: "Stubenrauch", note: "Owner with two restaurants on Starter (after a downgrade from Pro): the newer one is over the plan limit and offline." },
    restaurants: [
      { key: "gute-stube", name: "Gute Stube", phone: "+49 341 5550115", special: "Older of two restaurants on a Starter plan: stays online.", onlineThisMonth: 5 },
      { key: "kleine-stube", name: "Kleine Stube", phone: "+49 341 5550116", special: "Over the plan's restaurant limit (restaurants.over_plan_limit): booking page shows the panel, admin works, nothing deleted. An upgrade brings it back.", overPlanLimit: true },
    ],
  },
  {
    key: "wechsel",
    name: "Gasthof Wechsel OHG",
    plan: "pro",
    ageDays: 260,
    owner: { key: "wechselOwner", email: "inhaberin@gasthof-wechsel.test", firstName: "Wiebke", lastName: "Wechsler", note: "Owner with a downgrade from Pro to Starter scheduled for the period end in six days; has to pick which of two restaurants stays online. Loyalty add-on cancelled to the same date." },
    restaurants: [
      { key: "gasthof-wechsel", name: "Gasthof Wechsel", phone: "+49 711 5550117", special: "Pro until the period end in six days, then Starter (pending downgrade). Loyalty add-on ends on the same day.", onlineThisMonth: 12 },
      { key: "wechsel-biergarten", name: "Wechsel Biergarten", phone: "+49 711 5550118", special: "Second restaurant of an organisation whose downgrade to Starter is pending: goes offline with the downgrade unless the owner picks it.", onlineThisMonth: 4 },
    ],
  },
];

const TIMES = ["11:30", "12:30", "13:30", "18:00", "19:00", "20:00"];

export function seedBilling(ctx: Ctx) {
  const { clock, rows, manifest } = ctx;
  const monthStart = clock.on(clock.monthStart, "00:00");
  const period = clock.monthStart;
  const org = (key: string): OrgRow => {
    const row = rows.organisations.find((o) => o.id === orgId(key));
    if (!row) throw new Error(`seedBilling: organisation ${key} is not in the world`);
    return row;
  };
  /** 23:59:59.999 Berlin on the day `offset` days from today. */
  const endOfDay = (offset: number) => new Date(clock.at(offset + 1, "00:00").getTime() - 1);
  const daysAgo = (n: number, time = "09:00") => clock.at(-n, time);
  const inDays = (n: number, time = "09:00") => clock.at(n, time);

  // ── More organisations, each with an owner and a bookable restaurant ──
  for (const def of NEW_ORGS) {
    const createdAt = clock.at(-def.ageDays, "10:00");
    rows.organisations.push({
      id: orgId(def.key),
      name: def.name,
      plan: def.plan,
      billingEmail: def.owner.email,
      createdAt,
      updatedAt: createdAt,
    });
    manifest.ids.push({ group: "Organisations", label: `${def.key} · ${def.name} (${def.plan})`, id: orgId(def.key) });

    rows.users.push({
      id: userId(def.owner.key),
      orgId: orgId(def.key),
      firstName: def.owner.firstName,
      lastName: def.owner.lastName,
      email: def.owner.email,
      passwordHash: ctx.staffPasswordHash,
      role: "restaurant_owner",
      emailVerifiedAt: createdAt,
      lastLoginAt: clock.at(-1, "08:15"),
      createdAt,
      updatedAt: createdAt,
    });
    manifest.users.push({
      id: userId(def.owner.key),
      email: def.owner.email,
      password: STAFF_PASSWORD,
      role: "restaurant_owner",
      name: `${def.owner.firstName} ${def.owner.lastName}`,
      org: def.key,
      memberships: def.restaurants.map((r) => ({ slug: r.key, role: "restaurant_owner" })),
      note: def.owner.note,
    });

    def.restaurants.forEach((r, index) => {
      const id = restaurantId(r.key);
      // The second restaurant of an organisation is the newer one.
      const restaurantCreated = new Date(createdAt.getTime() + index * 60 * DAY_MS);
      rows.restaurants.push({
        id,
        orgId: orgId(def.key),
        slug: r.key,
        name: r.name,
        description: "Angelegt vom Abrechnungs-Seed.",
        city: "Musterstadt",
        country: "DE",
        phone: r.phone,
        email: def.owner.email,
        ownerEmail: def.owner.email,
        plan: def.plan,
        status: "active",
        minAdvanceHours: 0,
        maxPartySize: 8,
        overPlanLimit: r.overPlanLimit ?? false,
        createdAt: restaurantCreated,
        updatedAt: restaurantCreated,
      });
      manifest.restaurants.push({
        key: r.key,
        id,
        slug: r.key,
        name: r.name,
        status: "active",
        plan: def.plan,
        org: def.key,
        language: "de",
        special: r.special,
      });
      rows.userRestaurants.push({
        userId: userId(def.owner.key),
        restaurantId: id,
        role: "restaurant_owner",
        createdAt: new Date(createdAt.getTime() + index * 60_000),
      });
      for (let dow = 0; dow < 7; dow++) {
        rows.shifts.push({
          id: uid("shift", r.key, "Durchgehend", String(dow)),
          restaurantId: id,
          dayOfWeek: dow,
          name: "Durchgehend",
          startTime: "11:00",
          endTime: "22:00",
          capacity: 40,
          isActive: true,
          createdAt: restaurantCreated,
        });
      }
      for (let n = 1; n <= 6; n++) {
        rows.tables.push({
          id: uid("table", r.key, `T${n}`),
          restaurantId: id,
          name: `T${n}`,
          minCapacity: 1,
          maxCapacity: n <= 4 ? 4 : 8,
          sortOrder: n,
          createdAt: restaurantCreated,
        });
      }
      const guestIds: string[] = [];
      for (let g = 1; g <= 6; g++) {
        const guestId = uid("guest", r.key, `billing-${g}`);
        guestIds.push(guestId);
        rows.guests.push({
          id: guestId,
          restaurantId: id,
          firstName: ["Jana", "Ole", "Mira", "Timo", "Selin", "Paul"][g - 1],
          lastName: "Beispiel",
          email: `gast${g}@${r.key}.example.com`,
          phone: "",
          createdAt: restaurantCreated,
          updatedAt: restaurantCreated,
        });
      }

      // Online reservations made this month, spread over the month.
      const count = r.onlineThisMonth ?? 0;
      for (let i = 0; i < count; i++) {
        const date = clock.day(0).slice(0, 8) + String(1 + Math.floor((i * clock.daysInMonth) / count)).padStart(2, "0");
        const time = TIMES[i % TIMES.length];
        const visit = clock.on(date, time);
        const latest = Math.min(visit.getTime(), clock.now.getTime()) - 60_000;
        const span = Math.max(0, latest - monthStart.getTime());
        const made = new Date(monthStart.getTime() + Math.floor((span * (i + 1)) / (count + 1)));
        rows.reservations.push({
          id: uid("reservation", r.key, `billing-${i}`),
          restaurantId: id,
          guestId: guestIds[i % guestIds.length],
          tableId: uid("table", r.key, `T${1 + (i % 6)}`),
          date,
          time,
          partySize: 2 + (i % 3),
          durationMinutes: 90,
          status: visit.getTime() < clock.now.getTime() ? "completed" : "confirmed",
          source: "online",
          createdAt: made,
          updatedAt: made,
        });
      }
    });
  }

  // ── Billing state per organisation ───────────────────────────────────
  const subscribed = (key: string, extra: Partial<OrgRow> = {}): Partial<OrgRow> => ({
    billingStatus: "active",
    trialEndsAt: null,
    stripeCustomerId: `cus_seed_${key}`,
    stripeSubscriptionId: `sub_seed_${key}`,
    stripeSubscriptionStatus: "active",
    stripeSyncedAt: daysAgo(2),
    currentPeriodEnd: inDays(12, "10:00"),
    ...extra,
  });

  const states: Record<string, Partial<OrgRow>> = {
    // The base world (world.ts).
    kette: subscribed("kette", { addonLoyalty: true, foundingPartner: true }),
    pro: subscribed("pro", { addonLoyalty: true, currentPeriodEnd: inDays(20, "10:00") }),
    starter: subscribed("starter", { currentPeriodEnd: inDays(17, "10:00") }),
    eiscafe: subscribed("eiscafe", { currentPeriodEnd: inDays(8, "10:00") }),
    other: subscribed("other", { currentPeriodEnd: inDays(25, "10:00") }),
    // Trial ends tomorrow at 23:59 Berlin.
    bistro: { billingStatus: "trialing", trialEndsAt: endOfDay(1) },
    // Trial ended three days ago; the cron has stored the pause.
    vesuvio: {
      billingStatus: "paused",
      trialEndsAt: endOfDay(-3),
      pausedAt: endOfDay(-3),
      pausedReason: "trial_expired",
    },
    // No restaurants, no users: a fresh trial.
    empty: { billingStatus: "trialing", trialEndsAt: endOfDay(9) },

    // The states added here.
    pastdue: subscribed("pastdue", {
      billingStatus: "past_due",
      stripeSubscriptionStatus: "past_due",
      pastDueSince: daysAgo(5, "06:00"),
      currentPeriodEnd: inDays(25, "06:00"),
      addonLoyaltyEndedAt: daysAgo(20, "06:00"),
    }),
    kuendigung: subscribed("kuendigung", { cancelAtPeriodEnd: true, currentPeriodEnd: inDays(9, "10:00") }),
    gekuendigt: {
      billingStatus: "cancelled",
      trialEndsAt: null,
      stripeCustomerId: "cus_seed_gekuendigt",
      stripeSubscriptionId: "sub_seed_gekuendigt",
      stripeSubscriptionStatus: "canceled",
      stripeSyncedAt: daysAgo(10),
      pausedAt: daysAgo(10),
      pausedReason: "subscription_ended",
    },
    // Exempt: the trial date of the old model is long past and irrelevant.
    beta: { billingStatus: "trialing", trialEndsAt: daysAgo(300), billingExempt: true, foundingPartner: true },
    kulanz: subscribed("kulanz", { currentPeriodEnd: inDays(14, "10:00") }),
    limit: subscribed("limit", { currentPeriodEnd: inDays(21, "10:00") }),
    wechsel: subscribed("wechsel", {
      currentPeriodEnd: inDays(6, "10:00"),
      pendingPlan: "starter",
      pendingPlanFrom: inDays(6, "10:00"),
      addonLoyalty: true,
      addonLoyaltyEndedAt: inDays(6, "10:00"),
    }),
  };
  for (const [key, state] of Object.entries(states)) Object.assign(org(key), state);

  // The trial no longer lives on the restaurant.
  for (const r of rows.restaurants) {
    if (r.status === "trial") r.status = "active";
  }
  for (const r of manifest.restaurants) {
    if (r.status === "trial") r.status = "active";
  }

  // ── Usage of the current month, from the reservations ────────────────
  // Packs bought this month, per organisation.
  const packs: Record<string, number> = { eiscafe: 1 };
  // Credits left over from an earlier purchase.
  const olderCredits: Record<string, number> = { gekuendigt: 20 };

  const orgOfRestaurant = new Map(rows.restaurants.filter((r) => r.orgId).map((r) => [r.id!, r.orgId!]));
  const byOrg = new Map<string, typeof rows.reservations>();
  for (const res of rows.reservations) {
    const owner = orgOfRestaurant.get(res.restaurantId);
    if (!owner || res.source !== "online" || !res.createdAt) continue;
    if (res.createdAt.getTime() < monthStart.getTime()) continue;
    if (!byOrg.has(owner)) byOrg.set(owner, []);
    byOrg.get(owner)!.push(res);
  }

  const summary: Record<string, { used: number; packUsed: number; overage: number; counted: number; credits: number }> = {};
  const allKeys = [...Object.keys(states)];
  for (const key of allKeys) {
    const o = org(key);
    const plan = PLANS[(o.plan ?? "starter") as PlanId];
    const quota = plan.reservationQuota;
    const metered = !o.billingExempt && (o.billingStatus === "active" || o.billingStatus === "past_due" || o.billingStatus === "cancelled") && quota != null;
    const unmeteredBucket = o.billingExempt
      ? "exempt"
      : o.billingStatus === "trialing" || o.pausedReason === "trial_expired"
        ? "trial"
        : "unlimited";

    let credits = 0;
    const ledger = (delta: number, reason: string, at: Date, extra: Record<string, string | null> = {}) => {
      credits += delta;
      rows.creditLedger.push({
        id: uid("credit-ledger", key, String(rows.creditLedger.length)),
        orgId: o.id!,
        delta,
        reason,
        balanceAfter: credits,
        createdAt: at,
        ...extra,
      });
    };
    if (olderCredits[key]) {
      ledger(RESERVATION_PACK.size, "purchase", daysAgo(70), {
        stripeRef: `cs_seed_${key}_pack_old`,
        stripePaymentIntent: `pi_seed_${key}_pack_old`,
        note: `1 × ${RESERVATION_PACK.name}`,
      });
      // 30 of them were used in earlier months.
      ledger(olderCredits[key] - RESERVATION_PACK.size, "admin", daysAgo(40), { note: "Seed: Verbrauch aus früheren Monaten, zusammengefasst" });
    }

    const list = (byOrg.get(o.id!) ?? []).sort((a, b) => a.createdAt!.getTime() - b.createdAt!.getTime());
    let used = 0;
    let packUsed = 0;
    let overage = 0;
    let packBought = false;
    for (const res of list) {
      const released = res.status === "cancelled";
      let bucket: "plan" | "pack" | "overage" | "trial" | "unlimited" | "exempt";
      if (!metered) {
        bucket = unmeteredBucket;
      } else if (released || used < quota!) {
        // A cancelled reservation took a unit of the plan and gave it back.
        bucket = "plan";
        if (!released) used += 1;
      } else {
        if (packs[key] && !packBought) {
          // The pack was bought when the quota ran out.
          packBought = true;
          ledger(packs[key] * RESERVATION_PACK.size, "purchase", new Date(res.createdAt!.getTime() - 3_600_000), {
            stripeRef: `cs_seed_${key}_pack_1`,
            stripePaymentIntent: `pi_seed_${key}_pack_1`,
            note: `${packs[key]} × ${RESERVATION_PACK.name}`,
          });
        }
        if (credits > 0) {
          bucket = "pack";
          packUsed += 1;
          ledger(-1, "consume", res.createdAt!, { reservationId: res.id! });
        } else {
          bucket = "overage";
          overage += 1;
        }
      }
      rows.reservationUsage.push({
        reservationId: res.id!,
        orgId: o.id!,
        restaurantId: res.restaurantId,
        period,
        bucket,
        releasedAt: released ? (res.updatedAt ?? res.createdAt!) : null,
        createdAt: res.createdAt!,
      });
    }
    if (metered && overage > plan.graceReservations) {
      throw new Error(
        `seedBilling: ${key} has ${used + packUsed + overage} online reservations this month, more than quota plus grace of ${plan.name}. Give it a pack or fewer reservations.`,
      );
    }
    o.packCredits = credits;
    if (metered && list.length > 0) {
      const warnAt = Math.ceil(quota! * 0.8);
      rows.billingPeriods.push({
        orgId: o.id!,
        period,
        used,
        packUsed,
        overage,
        notified80At: used >= warnAt ? clock.minutesAgo(600) : null,
        notified100At: used >= quota! ? clock.minutesAgo(300) : null,
        notifiedGraceAt: overage > 0 ? clock.minutesAgo(120) : null,
        notifiedStoppedAt: null,
      });
      // The mails that belong to those marks went out already.
      const sentKinds = [
        used >= warnAt && "quota_80",
        used >= quota! && "quota_100",
        overage > 0 && "grace_started",
      ].filter((k): k is string => !!k);
      for (const kind of sentKinds) {
        rows.billingNotifications.push({ orgId: o.id!, kind, dedupeKey: period, sentAt: clock.minutesAgo(120) });
      }
    }
    summary[key] = { used, packUsed, overage, counted: list.filter((r) => r.status !== "cancelled").length, credits };
  }

  // ── Mails that already went out, so the first cron run sends only what is due now ──
  const sentMail = (key: string, kind: string, dedupeKey: string, at: Date) =>
    rows.billingNotifications.push({ orgId: orgId(key), kind, dedupeKey, sentAt: at });
  const berlinDate = (d: Date) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
  // bistro: the 4-day reminder is out; "ends tomorrow" is due on the next cron run.
  sentMail("bistro", "trial_ending_4", berlinDate(endOfDay(1)), daysAgo(3));
  for (const kind of ["trial_ending_4", "trial_ending_1", "trial_ending_0", "trial_expired"]) {
    sentMail("vesuvio", kind, berlinDate(endOfDay(-3)), daysAgo(3));
  }
  const pastDueKey = daysAgo(5, "06:00").toISOString().slice(0, 10);
  sentMail("pastdue", "payment_failed", pastDueKey, daysAgo(5, "06:00"));
  sentMail("pastdue", "payment_reminder", `${pastDueKey}:d3`, daysAgo(2, "06:00"));
  sentMail("kuendigung", "cancellation_scheduled", `sub_seed_kuendigung:${inDays(9, "10:00").toISOString().slice(0, 10)}`, daysAgo(4));
  sentMail("gekuendigt", "subscription_ended", "sub_seed_gekuendigt", daysAgo(10));

  // ── What the webhook knows about each subscription ───────────────────
  for (const key of allKeys) {
    const o = org(key);
    if (!o.stripeSubscriptionId) continue;
    const ended = o.stripeSubscriptionStatus === "canceled";
    rows.stripeObjects.push({
      objectId: o.stripeSubscriptionId,
      kind: "subscription",
      orgId: o.id!,
      lastEventCreated: ended ? daysAgo(10) : daysAgo(2),
      lastEventType: ended ? "customer.subscription.deleted" : "customer.subscription.updated",
      lastStatus: o.stripeSubscriptionStatus ?? null,
      ended,
    });
  }

  // ── LOGINS.md ────────────────────────────────────────────────────────
  // What world.ts and extras.ts wrote before billing existed.
  manifest.facts = manifest.facts.filter((f) => !f.group.startsWith("Intended subscription state"));
  manifest.gaps = manifest.gaps.filter(
    (g) => !/^(Subscription state per organisation|Monthly reservation counter|Reservation packs and pack credits|Loyalty add-on|restaurants\.status still carries trial)/.test(g),
  );
  const fix = (email: string, note: string) => {
    const user = manifest.users.find((u) => u.email === email);
    if (user) user.note = `${user.note.split(". ")[0]}. ${note}`;
  };
  fix("inhaber@pizzeria-vesuvio.test", "Owner whose trial ended three days ago: organisation paused, booking page shows the panel, admin and billing stay reachable, staff entries allowed for four more days.");
  fix("inhaber@bistro-morgenstund.test", "Owner whose trial ends tomorrow at 23:59 Berlin.");
  fix("inhaberin@cafe-morgenrot.test", "Owner of the starter restaurant at exactly 100 % of its quota (50 of 50, no pack): the next online booking uses the grace allowance.");
  fix("inhaber@eiscafe-venezia.test", "Owner of the starter restaurant with a reservation pack: quota used up, 12 pack credits consumed, 38 left, ledger filled.");
  const special = (slug: string, text: string) => {
    const r = manifest.restaurants.find((m) => m.slug === slug);
    if (r) r.special = text;
  };
  special("bistro-morgenstund", "Organisation on its trial, which ends tomorrow at 23:59 Berlin; the cron sends the \"ends tomorrow\" mail on its next run. Side-by-side hero selected but no hero image uploaded.");
  special("pizzeria-vesuvio", "Trial ended three days ago without a subscription: organisation paused. Booking page shows the panel with the phone number; admin, billing and existing reservations stay usable; staff may still enter reservations for four more days.");
  special("cafe-morgenrot", "Starter plan exactly at its monthly quota: 50 of 50 counted, no pack. The next online booking is the first of 10 free grace reservations.");
  special("eiscafe-venezia", "Starter plan over its quota with a pack: 50 counted against the plan, 12 against one reservation pack, 38 pack credits left, ledger with purchase and consumption rows.");

  const describe = (key: string): string => {
    const o = org(key);
    const s = summary[key];
    const plan = PLANS[(o.plan ?? "starter") as PlanId];
    const state = o.billingExempt
      ? "exempt (no charge, no quota, never paused)"
      : o.billingStatus === "trialing"
        ? `trialing until ${o.trialEndsAt ? berlinDate(o.trialEndsAt) : "open end"}`
        : o.billingStatus === "paused"
          ? `paused (${o.pausedReason}) since ${berlinDate(o.pausedAt!)}`
          : o.billingStatus === "cancelled"
            ? `cancelled since ${berlinDate(o.pausedAt!)}`
            : o.billingStatus === "past_due"
              ? `past due since ${berlinDate(o.pastDueSince!)} (online booking pauses 14 days later)`
              : o.cancelAtPeriodEnd
                ? `active, cancelled to ${berlinDate(o.currentPeriodEnd!)}`
                : "active";
    const usage =
      plan.reservationQuota == null || o.billingExempt || o.billingStatus === "trialing" || o.billingStatus === "paused"
        ? `${s.counted} online reservations this month, not metered`
        : `${s.used} of ${plan.reservationQuota} used, ${s.packUsed} from packs, ${s.overage} of ${plan.graceReservations} grace`;
    const extras = [
      o.pendingPlan ? `downgrade to ${PLANS[o.pendingPlan as PlanId].name} on ${berlinDate(o.pendingPlanFrom!)}` : "",
      o.addonLoyalty ? (o.addonLoyaltyEndedAt ? `loyalty add-on until ${berlinDate(o.addonLoyaltyEndedAt)}` : "loyalty add-on") : o.addonLoyaltyEndedAt ? `loyalty add-on ended ${berlinDate(o.addonLoyaltyEndedAt)}` : "",
      o.foundingPartner ? "founding partner" : "",
      o.packCredits ? `${o.packCredits} pack credits` : "",
    ].filter(Boolean);
    return `${key} · ${o.name} (${plan.name}): ${state}; ${usage}${extras.length ? `; ${extras.join(", ")}` : ""}.`;
  };
  for (const key of allKeys) {
    manifest.facts.push({ group: "Subscription state per organisation", text: describe(key) });
  }
  manifest.facts.push({
    group: "Subscription state per organisation",
    text:
      "zum-loewen has no organisation and therefore no billing state: nothing is blocked for it. " +
      "grillhaus-feuerstelle is locked by the platform (restaurants.status = suspended), which is independent of billing. " +
      "The Stripe ids (cus_seed_…, sub_seed_…) are made up; no seeded organisation exists at Stripe.",
  });
}
