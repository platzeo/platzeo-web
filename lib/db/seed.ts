import "dotenv/config";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import bcrypt from "bcryptjs";
import * as schema from "./schema";

async function seed() {
  const client = postgres(process.env.DATABASE_URL!, { max: 1 });
  const db = drizzle(client, { schema });

  console.log("Seeding database...");

  // ─── Organisations ──────────────────────────────────────────────
  const [org1] = await db
    .insert(schema.organisations)
    .values([
      {
        name: "Bella Italia GmbH",
        plan: "kette",
        billingEmail: "billing@bella-italia.de",
      },
      {
        name: "Asian Fusion Group",
        plan: "pro",
        billingEmail: "admin@asian-fusion.de",
      },
      {
        name: "Burgerei Holding",
        plan: "kette",
        billingEmail: "finance@burgerei.de",
      },
      {
        name: "Mediterranean Concepts",
        plan: "pro",
        billingEmail: "office@med-concepts.de",
      },
    ])
    .returning();

  console.log("  ✓ Organisations");

  // ─── Restaurants ────────────────────────────────────────────────
  const [restaurant] = await db
    .insert(schema.restaurants)
    .values({
      orgId: org1.id,
      slug: "bella-italia-mitte",
      name: "Bella Italia",
      description:
        "Authentische italienische Küche im Herzen von Berlin. Frische Pasta, neapolitanische Pizza und handverlesene Weine.",
      address: "Unter den Linden 42, 10117 Berlin",
      city: "Berlin",
      country: "DE",
      phone: "+49 30 12345678",
      email: "reservierung@bella-italia-berlin.de",
      primaryColor: "#14422b",
      plan: "kette",
      status: "active",
      ownerEmail: "mitte@bella-italia.de",
      customDomain: "reservieren.bella-italia-mitte.de",
      minAdvanceHours: 2,
      maxAdvanceDays: 60,
      slotIntervalMinutes: 30,
      defaultTurnoverMinutes: 90,
      turnoverByPartySize: {
        "1": 60,
        "2": 75,
        "3": 90,
        "4": 90,
        "5": 105,
        "6": 120,
        "7": 120,
        "8": 120,
      },
      bufferMinutes: 15,
      maxPartySize: 8,
      requestModeAbovePartySize: 6,
      confirmationMode: "instant",
    })
    .returning();

  console.log("  ✓ Restaurant: Bella Italia");

  // ─── Areas ──────────────────────────────────────────────────────
  const [areaInnen, areaTerr, areaPriv] = await db
    .insert(schema.areas)
    .values([
      {
        restaurantId: restaurant.id,
        name: "Innenbereich",
        sortOrder: 0,
        isActive: true,
        isOnlineBookable: true,
      },
      {
        restaurantId: restaurant.id,
        name: "Terrasse",
        sortOrder: 1,
        isActive: true,
        isOnlineBookable: true,
      },
      {
        restaurantId: restaurant.id,
        name: "Privatraum",
        sortOrder: 2,
        isActive: true,
        isOnlineBookable: false,
      },
    ])
    .returning();

  console.log("  ✓ Areas");

  // ─── Tags ───────────────────────────────────────────────────────
  const [tagFenster, tagRollstuhl, tagTerrasse, tagPrivat] = await db
    .insert(schema.tags)
    .values([
      { restaurantId: restaurant.id, name: "Fensterplatz", sortOrder: 0 },
      { restaurantId: restaurant.id, name: "Rollstuhlgerecht", sortOrder: 1 },
      { restaurantId: restaurant.id, name: "Terrasse", sortOrder: 2 },
      { restaurantId: restaurant.id, name: "Privatraum", sortOrder: 3 },
    ])
    .returning();

  console.log("  ✓ Tags");

  // ─── Tables ─────────────────────────────────────────────────────
  const insertedTables = await db
    .insert(schema.tables)
    .values([
      {
        restaurantId: restaurant.id,
        areaId: areaInnen.id,
        name: "Tisch 1",
        minCapacity: 1,
        maxCapacity: 2,
        isOnlineBookable: true,
        isCombinable: false,
        status: "free" as const,
        tags: [],
        sortOrder: 0,
      },
      {
        restaurantId: restaurant.id,
        areaId: areaInnen.id,
        name: "Tisch 2",
        minCapacity: 1,
        maxCapacity: 2,
        isOnlineBookable: true,
        isCombinable: false,
        status: "free" as const,
        tags: [],
        sortOrder: 1,
      },
      {
        restaurantId: restaurant.id,
        areaId: areaInnen.id,
        name: "Tisch 3",
        minCapacity: 2,
        maxCapacity: 4,
        isOnlineBookable: true,
        isCombinable: true,
        status: "free" as const,
        tags: [tagFenster.id],
        sortOrder: 2,
      },
      {
        restaurantId: restaurant.id,
        areaId: areaInnen.id,
        name: "Tisch 4",
        minCapacity: 2,
        maxCapacity: 4,
        isOnlineBookable: true,
        isCombinable: true,
        status: "free" as const,
        tags: [],
        sortOrder: 3,
      },
      {
        restaurantId: restaurant.id,
        areaId: areaInnen.id,
        name: "Tisch 5",
        minCapacity: 4,
        maxCapacity: 6,
        isOnlineBookable: true,
        isCombinable: true,
        status: "free" as const,
        tags: [],
        sortOrder: 4,
      },
      {
        restaurantId: restaurant.id,
        areaId: areaInnen.id,
        name: "Tisch 6",
        minCapacity: 4,
        maxCapacity: 6,
        isOnlineBookable: true,
        isCombinable: false,
        status: "free" as const,
        tags: [tagRollstuhl.id],
        sortOrder: 5,
      },
      {
        restaurantId: restaurant.id,
        areaId: areaTerr.id,
        name: "Tisch 7",
        minCapacity: 2,
        maxCapacity: 4,
        isOnlineBookable: true,
        isCombinable: false,
        status: "free" as const,
        tags: [tagTerrasse.id],
        sortOrder: 6,
      },
      {
        restaurantId: restaurant.id,
        areaId: areaTerr.id,
        name: "Tisch 8",
        minCapacity: 2,
        maxCapacity: 4,
        isOnlineBookable: true,
        isCombinable: false,
        status: "free" as const,
        tags: [tagTerrasse.id],
        sortOrder: 7,
      },
      {
        restaurantId: restaurant.id,
        areaId: areaTerr.id,
        name: "Tisch 9",
        minCapacity: 4,
        maxCapacity: 8,
        isOnlineBookable: true,
        isCombinable: false,
        status: "free" as const,
        tags: [tagTerrasse.id],
        sortOrder: 8,
      },
      {
        restaurantId: restaurant.id,
        areaId: areaPriv.id,
        name: "Salon",
        minCapacity: 8,
        maxCapacity: 16,
        isOnlineBookable: false,
        isCombinable: false,
        status: "free" as const,
        tags: [tagPrivat.id],
        sortOrder: 9,
      },
    ])
    .returning();

  console.log("  ✓ Tables (10)");

  // ─── Shifts (opening hours) ─────────────────────────────────────
  // dayOfWeek: 0=Monday … 6=Sunday
  await db.insert(schema.shifts).values([
    // Monday closed - no shifts
    // Tuesday: Abend
    {
      restaurantId: restaurant.id,
      dayOfWeek: 1,
      name: "Abend",
      startTime: "18:00",
      endTime: "22:30",
      capacity: 60,
    },
    // Wednesday: Abend
    {
      restaurantId: restaurant.id,
      dayOfWeek: 2,
      name: "Abend",
      startTime: "18:00",
      endTime: "22:30",
      capacity: 60,
    },
    // Thursday: Mittagstisch + Abend
    {
      restaurantId: restaurant.id,
      dayOfWeek: 3,
      name: "Mittagstisch",
      startTime: "12:00",
      endTime: "14:30",
      capacity: 40,
    },
    {
      restaurantId: restaurant.id,
      dayOfWeek: 3,
      name: "Abend",
      startTime: "18:00",
      endTime: "22:30",
      capacity: 60,
    },
    // Friday: Mittagstisch + Abend
    {
      restaurantId: restaurant.id,
      dayOfWeek: 4,
      name: "Mittagstisch",
      startTime: "12:00",
      endTime: "14:30",
      capacity: 40,
    },
    {
      restaurantId: restaurant.id,
      dayOfWeek: 4,
      name: "Abend",
      startTime: "18:00",
      endTime: "23:00",
      capacity: 60,
    },
    // Saturday: Mittagstisch + Abend
    {
      restaurantId: restaurant.id,
      dayOfWeek: 5,
      name: "Mittagstisch",
      startTime: "12:00",
      endTime: "15:00",
      capacity: 50,
    },
    {
      restaurantId: restaurant.id,
      dayOfWeek: 5,
      name: "Abend",
      startTime: "18:00",
      endTime: "23:00",
      capacity: 60,
    },
    // Sunday: Brunch
    {
      restaurantId: restaurant.id,
      dayOfWeek: 6,
      name: "Brunch",
      startTime: "11:30",
      endTime: "15:00",
      capacity: 50,
    },
  ]);

  console.log("  ✓ Shifts (opening hours)");

  // ─── Guests ─────────────────────────────────────────────────────
  const guestsData = [
    {
      restaurantId: restaurant.id,
      firstName: "Sophie",
      lastName: "Müller",
      email: "s.mueller@email.de",
      phone: "+49 151 1234567",
      noShowCount: 0,
    },
    {
      restaurantId: restaurant.id,
      firstName: "Thomas",
      lastName: "Schmidt",
      email: "t.schmidt@email.de",
      phone: "+49 170 9876543",
      noShowCount: 0,
    },
    {
      restaurantId: restaurant.id,
      firstName: "Maria",
      lastName: "Garcia",
      email: "m.garcia@email.de",
      phone: "+49 160 5551234",
      noShowCount: 0,
    },
    {
      restaurantId: restaurant.id,
      firstName: "Lukas",
      lastName: "Weber",
      email: "l.weber@email.de",
      phone: "+49 176 7778888",
      noShowCount: 0,
    },
    {
      restaurantId: restaurant.id,
      firstName: "Anna",
      lastName: "Becker",
      email: "a.becker@email.de",
      phone: "+49 162 3334444",
      noShowCount: 1,
    },
    {
      restaurantId: restaurant.id,
      firstName: "Felix",
      lastName: "Hoffmann",
      email: "f.hoffmann@email.de",
      phone: "+49 157 6667777",
      noShowCount: 0,
    },
    {
      restaurantId: restaurant.id,
      firstName: "Julia",
      lastName: "Braun",
      email: "j.braun@email.de",
      phone: "+49 151 2223333",
      noShowCount: 0,
    },
    {
      restaurantId: restaurant.id,
      firstName: "Max",
      lastName: "Schäfer",
      email: "m.schaefer@email.de",
      phone: "+49 175 8889999",
      noShowCount: 0,
    },
  ];

  const insertedGuests = await db
    .insert(schema.guests)
    .values(guestsData)
    .returning();

  console.log("  ✓ Guests (8)");

  // ─── Reservations ───────────────────────────────────────────────
  const today = new Date().toISOString().split("T")[0];

  await db.insert(schema.reservations).values([
    {
      restaurantId: restaurant.id,
      guestId: insertedGuests[0].id,
      tableId: insertedTables[0].id,
      date: today,
      time: "18:00",
      partySize: 2,
      durationMinutes: 90,
      status: "seated" as const,
      source: "online" as const,
      occasion: "Geburtstag",
      notes: "Blumen auf dem Tisch bitte",
    },
    {
      restaurantId: restaurant.id,
      guestId: insertedGuests[1].id,
      tableId: insertedTables[4].id,
      date: today,
      time: "18:30",
      partySize: 4,
      durationMinutes: 90,
      status: "confirmed" as const,
      source: "google" as const,
    },
    {
      restaurantId: restaurant.id,
      guestId: insertedGuests[2].id,
      tableId: insertedTables[4].id,
      date: today,
      time: "19:00",
      partySize: 6,
      durationMinutes: 120,
      status: "confirmed" as const,
      source: "phone" as const,
      occasion: "Jubiläum",
    },
    {
      restaurantId: restaurant.id,
      guestId: insertedGuests[3].id,
      tableId: insertedTables[2].id,
      date: today,
      time: "19:30",
      partySize: 2,
      durationMinutes: 75,
      status: "confirmed" as const,
      source: "online" as const,
    },
    {
      restaurantId: restaurant.id,
      guestId: insertedGuests[4].id,
      date: today,
      time: "20:00",
      partySize: 3,
      durationMinutes: 90,
      status: "pending" as const,
      source: "online" as const,
    },
    {
      restaurantId: restaurant.id,
      guestId: insertedGuests[5].id,
      date: today,
      time: "20:30",
      partySize: 8,
      durationMinutes: 120,
      status: "confirmed" as const,
      source: "phone" as const,
      notes: "Geburtstag - Torte um 22 Uhr bitte bereitstellen",
    },
    {
      restaurantId: restaurant.id,
      guestId: insertedGuests[6].id,
      date: today,
      time: "21:00",
      partySize: 2,
      durationMinutes: 75,
      status: "confirmed" as const,
      source: "online" as const,
    },
    {
      restaurantId: restaurant.id,
      guestId: insertedGuests[7].id,
      tableId: insertedTables[1].id,
      date: today,
      time: "18:00",
      partySize: 1,
      durationMinutes: 60,
      status: "cancelled" as const,
      source: "online" as const,
    },
  ]);

  console.log("  ✓ Reservations (8)");

  // ─── Users ──────────────────────────────────────────────────────
  const adminPasswordHash = await bcrypt.hash("admin123", 12);
  const ownerPasswordHash = await bcrypt.hash("owner123", 12);

  const [adminUser, ownerUser] = await db
    .insert(schema.users)
    .values([
      {
        firstName: "Platform",
        lastName: "Admin",
        email: "admin@platzeo.de",
        passwordHash: adminPasswordHash,
        role: "platform_admin" as const,
        orgId: org1.id,
      },
      {
        firstName: "Marco",
        lastName: "Rossi",
        email: "marco@bella-italia.de",
        passwordHash: ownerPasswordHash,
        role: "restaurant_owner" as const,
        orgId: org1.id,
      },
    ])
    .returning();

  // Link restaurant owner to Bella Italia
  await db.insert(schema.userRestaurants).values({
    userId: ownerUser.id,
    restaurantId: restaurant.id,
    role: "restaurant_owner",
  });

  console.log("  ✓ Users (platform admin + restaurant owner)");

  console.log("\nSeed complete!");
  await client.end();
  process.exit(0);
}

seed().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
