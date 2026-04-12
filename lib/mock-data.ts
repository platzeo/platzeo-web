import type { Restaurant, Reservation, Table, Area } from "./types";

export const mockRestaurant: Restaurant = {
  id: "r1",
  slug: "bella-italia-mitte",
  name: "Bella Italia",
  description:
    "Authentische italienische Küche im Herzen von Berlin. Frische Pasta, neapolitanische Pizza und handverlesene Weine.",
  address: "Unter den Linden 42, 10117 Berlin",
  phone: "+49 30 12345678",
  email: "reservierung@bella-italia-berlin.de",
  primaryColor: "#14422b",
  openingHours: {
    monday:    { open: false, shifts: [] },
    tuesday:   { open: true, shifts: [{ id: "s1", name: "Abend",     start: "18:00", end: "22:30", capacity: 60 }] },
    wednesday: { open: true, shifts: [{ id: "s2", name: "Abend",     start: "18:00", end: "22:30", capacity: 60 }] },
    thursday:  { open: true, shifts: [{ id: "s3", name: "Mittagstisch", start: "12:00", end: "14:30", capacity: 40 }, { id: "s4", name: "Abend", start: "18:00", end: "22:30", capacity: 60 }] },
    friday:    { open: true, shifts: [{ id: "s5", name: "Mittagstisch", start: "12:00", end: "14:30", capacity: 40 }, { id: "s6", name: "Abend", start: "18:00", end: "23:00", capacity: 60 }] },
    saturday:  { open: true, shifts: [{ id: "s7", name: "Mittagstisch", start: "12:00", end: "15:00", capacity: 50 }, { id: "s8", name: "Abend", start: "18:00", end: "23:00", capacity: 60 }] },
    sunday:    { open: true, shifts: [{ id: "s9", name: "Brunch",    start: "11:30", end: "15:00", capacity: 50 }] },
  },
  bookingSettings: {
    minAdvanceHours: 2,
    maxAdvanceDays: 60,
    slotIntervalMinutes: 30,
    defaultTurnoverMinutes: 90,
    turnoverByPartySize: { "1": 60, "2": 75, "3": 90, "4": 90, "5": 105, "6": 120, "7": 120, "8": 120 },
    bufferMinutes: 15,
    maxPartySize: 8,
    requestModeAbovePartySize: 6,
    confirmationMode: "instant",
  },
};

export const mockAreas: Area[] = [
  { id: "a1", restaurantId: "r1", name: "Innenbereich", isActive: true, isOnlineBookable: true },
  { id: "a2", restaurantId: "r1", name: "Terrasse", isActive: true, isOnlineBookable: true },
  { id: "a3", restaurantId: "r1", name: "Privatraum", isActive: true, isOnlineBookable: false },
];

export const mockTables: Table[] = [
  { id: "t1",  restaurantId: "r1", name: "Tisch 1",  area: "Innenbereich", minCapacity: 1, maxCapacity: 2,  isOnlineBookable: true,  isCombinable: false, status: "occupied",    tags: [] },
  { id: "t2",  restaurantId: "r1", name: "Tisch 2",  area: "Innenbereich", minCapacity: 1, maxCapacity: 2,  isOnlineBookable: true,  isCombinable: false, status: "reserved",    tags: [] },
  { id: "t3",  restaurantId: "r1", name: "Tisch 3",  area: "Innenbereich", minCapacity: 2, maxCapacity: 4,  isOnlineBookable: true,  isCombinable: true,  status: "free",        tags: ["Fensterplatz"] },
  { id: "t4",  restaurantId: "r1", name: "Tisch 4",  area: "Innenbereich", minCapacity: 2, maxCapacity: 4,  isOnlineBookable: true,  isCombinable: true,  status: "free",        tags: [] },
  { id: "t5",  restaurantId: "r1", name: "Tisch 5",  area: "Innenbereich", minCapacity: 4, maxCapacity: 6,  isOnlineBookable: true,  isCombinable: true,  status: "reserved",    tags: [] },
  { id: "t6",  restaurantId: "r1", name: "Tisch 6",  area: "Innenbereich", minCapacity: 4, maxCapacity: 6,  isOnlineBookable: true,  isCombinable: false, status: "free",        tags: ["Rollstuhlgerecht"] },
  { id: "t7",  restaurantId: "r1", name: "Tisch 7",  area: "Terrasse",     minCapacity: 2, maxCapacity: 4,  isOnlineBookable: true,  isCombinable: false, status: "occupied",    tags: ["Terrasse"] },
  { id: "t8",  restaurantId: "r1", name: "Tisch 8",  area: "Terrasse",     minCapacity: 2, maxCapacity: 4,  isOnlineBookable: true,  isCombinable: false, status: "free",        tags: ["Terrasse"] },
  { id: "t9",  restaurantId: "r1", name: "Tisch 9",  area: "Terrasse",     minCapacity: 4, maxCapacity: 8,  isOnlineBookable: true,  isCombinable: false, status: "free",        tags: ["Terrasse"] },
  { id: "t10", restaurantId: "r1", name: "Salon",    area: "Privatraum",   minCapacity: 8, maxCapacity: 16, isOnlineBookable: false, isCombinable: false, status: "free",        tags: ["Privatraum"] },
];

const today = new Date().toISOString().split("T")[0];

export const mockReservations: Reservation[] = [
  {
    id: "rv1", restaurantId: "r1", guestId: "g1",
    guest: { id: "g1", firstName: "Sophie",   lastName: "Müller",    email: "s.mueller@email.de",   phone: "+49 151 1234567", noShowCount: 0 },
    date: today, time: "18:00", partySize: 2, durationMinutes: 90,
    tableId: "t1", table: mockTables[0],
    status: "seated", source: "online", createdAt: new Date().toISOString(),
    occasion: "Geburtstag", notes: "Blumen auf dem Tisch bitte",
  },
  {
    id: "rv2", restaurantId: "r1", guestId: "g2",
    guest: { id: "g2", firstName: "Thomas",   lastName: "Schmidt",   email: "t.schmidt@email.de",   phone: "+49 170 9876543", noShowCount: 0 },
    date: today, time: "18:30", partySize: 4, durationMinutes: 90,
    tableId: "t5", table: mockTables[4],
    status: "confirmed", source: "google", createdAt: new Date().toISOString(),
  },
  {
    id: "rv3", restaurantId: "r1", guestId: "g3",
    guest: { id: "g3", firstName: "Maria",    lastName: "Garcia",    email: "m.garcia@email.de",    phone: "+49 160 5551234", noShowCount: 0 },
    date: today, time: "19:00", partySize: 6, durationMinutes: 120,
    tableId: "t5", table: mockTables[4],
    status: "confirmed", source: "phone", createdAt: new Date().toISOString(),
    occasion: "Jubiläum",
  },
  {
    id: "rv4", restaurantId: "r1", guestId: "g4",
    guest: { id: "g4", firstName: "Lukas",    lastName: "Weber",     email: "l.weber@email.de",     phone: "+49 176 7778888", noShowCount: 0 },
    date: today, time: "19:30", partySize: 2, durationMinutes: 75,
    tableId: "t3", table: mockTables[2],
    status: "confirmed", source: "online", createdAt: new Date().toISOString(),
  },
  {
    id: "rv5", restaurantId: "r1", guestId: "g5",
    guest: { id: "g5", firstName: "Anna",     lastName: "Becker",    email: "a.becker@email.de",    phone: "+49 162 3334444", noShowCount: 1 },
    date: today, time: "20:00", partySize: 3, durationMinutes: 90,
    status: "pending", source: "online", createdAt: new Date().toISOString(),
  },
  {
    id: "rv6", restaurantId: "r1", guestId: "g6",
    guest: { id: "g6", firstName: "Felix",    lastName: "Hoffmann",  email: "f.hoffmann@email.de",  phone: "+49 157 6667777", noShowCount: 0 },
    date: today, time: "20:30", partySize: 8, durationMinutes: 120,
    status: "confirmed", source: "phone", createdAt: new Date().toISOString(),
    notes: "Geburtstag - Torte um 22 Uhr bitte bereitstellen",
  },
  {
    id: "rv7", restaurantId: "r1", guestId: "g7",
    guest: { id: "g7", firstName: "Julia",    lastName: "Braun",     email: "j.braun@email.de",     phone: "+49 151 2223333", noShowCount: 0 },
    date: today, time: "21:00", partySize: 2, durationMinutes: 75,
    status: "confirmed", source: "online", createdAt: new Date().toISOString(),
  },
  {
    id: "rv8", restaurantId: "r1", guestId: "g8",
    guest: { id: "g8", firstName: "Max",      lastName: "Schäfer",   email: "m.schaefer@email.de",  phone: "+49 175 8889999", noShowCount: 0 },
    date: today, time: "18:00", partySize: 1, durationMinutes: 60,
    tableId: "t2", table: mockTables[1],
    status: "cancelled", source: "online", createdAt: new Date().toISOString(),
  },
];

export const todayStats = {
  totalReservations: mockReservations.filter(r => r.status !== "cancelled").length,
  totalCovers: mockReservations
    .filter(r => r.status !== "cancelled")
    .reduce((sum, r) => sum + r.partySize, 0),
  seated: mockReservations.filter(r => r.status === "seated").length,
  pending: mockReservations.filter(r => r.status === "pending").length,
  freeTables: mockTables.filter(t => t.status === "free").length,
  occupiedTables: mockTables.filter(t => t.status === "occupied").length,
};
