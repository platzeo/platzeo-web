/**
 * The import of guests and coming reservations: check, run, undo.
 *
 * A file waits in `data_imports` until it is imported. The check goes over
 * all rows without writing and says what would happen. Running and undoing
 * are jobs: the route starts them in its own process and answers at once,
 * the page asks how far they are. Each batch is one transaction that also
 * moves the counter, so a job that dies with its process goes on where it
 * stopped: with the next look at its progress or the cron that comes every
 * minute (resumeImports).
 *
 * What it writes:
 *  - guests are matched and filled as lib/import/match.ts says,
 *  - reservations get their table from lib/import/tables.ts and stay without
 *    one when nothing is free,
 *  - nobody gets a mail, now or later: `reminder_sent_at` is set to when the
 *    reminder would be due, which counts as sent (lib/reminders.ts). A
 *    reservation that is moved afterwards is reminded as usual,
 *  - no webhooks and no units of the plan, and one entry in the activity log
 *    for the import as a whole.
 *
 * Nothing of a file goes into the log: errors are named by their code.
 */
import { createHash, randomUUID } from "node:crypto";
import { and, count, desc, eq, getTableColumns, inArray, isNotNull, lt, ne, notExists, or, sql } from "drizzle-orm";
import { db } from "@/lib/db";
import {
  dataImportChanges,
  dataImports,
  guests,
  loyaltyCards,
  loyaltyTransactions,
  reservations,
  resourceBookings,
  users,
} from "@/lib/db/schema";
import { adjacentDates, bookingLock } from "@/lib/availability";
import { addDaysStr, zonedDateTime } from "@/lib/dates";
import { recordEvent, type EventBy, type Tx } from "@/lib/events";
import { phoneOnlyGuestEmail } from "@/lib/guest-placeholder";
import { germanDay } from "@/app/api/admin/guests/_lib/export-format";
import type { ImportKind, Mapping } from "./columns";
import { additions, GuestIndex, standInEmail, type GuestPatch, type KnownGuest } from "./match";
import { readTable } from "./read-file";
import { readRows, type GoodRow, type Problem } from "./rows";
import { DayBook } from "./tables";
import { phoneKey, type SlashOrder } from "./values";

export type ImportRow = typeof dataImports.$inferSelect;

/** How long an import can be undone. */
export const UNDO_DAYS = 7;
/** A file nobody imported is deleted after this. */
const FILE_HOURS = 24;
/** Without a sign of life for this long a job counts as dead. */
const DEAD_AFTER_MS = 60_000;
const GUEST_BATCH = 250;
/** Smaller: a batch holds the locks of all its days. */
const RESERVATION_BATCH = 50;
const UNDO_BATCH = 200;

export type ImportResult = {
  guestsCreated: number;
  guestsFilled: number;
  guestsUnchanged: number;
  /** New guests whose row fitted several guests with the same number. */
  possibleDuplicates: number;
  consents: number;
  reservationsCreated: number;
  requests: number;
  withoutTable: number;
  reservationsExisting: number;
  /** Left out: this guest already has another party at that time. */
  clashes: number;
};
const NOTHING_DONE: ImportResult = {
  guestsCreated: 0,
  guestsFilled: 0,
  guestsUnchanged: 0,
  possibleDuplicates: 0,
  consents: 0,
  reservationsCreated: 0,
  requests: 0,
  withoutTable: 0,
  reservationsExisting: 0,
  clashes: 0,
};

const guestColumns = {
  id: guests.id,
  firstName: guests.firstName,
  lastName: guests.lastName,
  email: guests.email,
  phone: guests.phone,
  notes: guests.notes,
};

const breathe = () => new Promise<void>((resolve) => setImmediate(resolve));

const loadIndex = async (restaurantId: string) =>
  new GuestIndex(await db.select(guestColumns).from(guests).where(eq(guests.restaurantId, restaurantId)));

const clashReason = (partySize: number) =>
  `Der Gast hat zu dieser Zeit schon eine Reservierung für ${partySize} ${partySize === 1 ? "Person" : "Personen"}.`;

const labelOf = (row: GoodRow) =>
  [`${row.guest.firstName} ${row.guest.lastName}`.trim(), row.reservation && `${germanDay(row.reservation.date)} ${row.reservation.time}`]
    .filter(Boolean)
    .join(", ");

// ─── Check ──────────────────────────────────────────────────────────

export type ImportCheck = {
  result: ImportResult;
  past: number;
  ended: number;
  consentWithoutDate: number;
  problems: Problem[];
  /** Reservations no table is free for. */
  withoutTable: Problem[];
  /** Rows that fit several guests and become a new one. */
  possibleDuplicates: Problem[];
  /** A date like 03/04/2027 that the file does not explain, and how it was read. */
  openDate: string | null;
  dateOrder: SlashOrder;
};

/** What the import would do. Writes nothing. */
export async function checkImport(row: ImportRow, kind: ImportKind, mapping: Mapping, now = new Date()): Promise<ImportCheck> {
  const table = readTable(row.file!);
  const read = await readRows(table, kind, mapping, now, row.dateOrder);
  const index = await loadIndex(row.restaurantId);
  const book =
    kind === "reservations"
      ? await DayBook.load(db, row.restaurantId, [...new Set(read.good.map((r) => r.reservation!.date))], now)
      : null;
  const result = { ...NOTHING_DONE };
  const problems = [...read.problems];
  const withoutTable: Problem[] = [];
  const possibleDuplicates: Problem[] = [];
  const counted = new Set<string>();
  let seen = 0;
  for (const good of read.good) {
    if (++seen % 200 === 0) await breathe();
    const known = index.find(good);
    if (book && known) {
      const there = book.existing(known.id, good.reservation!);
      if (there && there.partySize !== good.reservation!.partySize) {
        problems.push({ line: good.line, label: labelOf(good), reason: clashReason(there.partySize) });
        result.clashes++;
        continue;
      }
    }
    const patch = known ? additions(known, good.guest) : null;
    const guest: KnownGuest = known
      ? { ...known, ...patch }
      : { id: randomUUID(), ...pickGuest(good), notes: good.guest.notes || null };
    // A guest with several rows counts once.
    if (!counted.has(guest.id)) {
      if (!known) result.guestsCreated++;
      else if (Object.keys(patch!).length > 0) result.guestsFilled++;
      else result.guestsUnchanged++;
      counted.add(guest.id);
    }
    if (!known && good.guest.consentAt) result.consents++;
    if (!known && index.isAmbiguous(good)) {
      result.possibleDuplicates++;
      possibleDuplicates.push({ line: good.line, label: labelOf(good), reason: "Name und Nummer passen auf mehrere Gäste." });
    }
    index.put(guest);
    if (!book) continue;
    const r = good.reservation!;
    if (book.existing(guest.id, r)) {
      result.reservationsExisting++;
      continue;
    }
    const tableIds = book.tablesFor(r);
    result.reservationsCreated++;
    if (r.status === "pending") result.requests++;
    if (tableIds.length === 0) {
      result.withoutTable++;
      withoutTable.push({ line: good.line, label: labelOf(good), reason: "Kein Tisch frei." });
    }
    book.add({
      guestId: guest.id,
      date: r.date,
      time: r.time,
      partySize: r.partySize,
      status: r.status,
      tableId: tableIds[0] ?? null,
      combinedTableIds: tableIds.length > 1 ? tableIds : [],
      durationMinutes: book.duration(r),
    });
  }
  problems.sort((a, b) => a.line - b.line);
  const { past, ended, consentWithoutDate, openDate, dateOrder } = read;
  return { result, past, ended, consentWithoutDate, openDate, dateOrder, problems, withoutTable, possibleDuplicates };
}

const pickGuest = (row: GoodRow) => ({
  firstName: row.guest.firstName,
  lastName: row.guest.lastName,
  email: row.guest.email ?? standInEmail(row),
  phone: row.guest.phone,
});

// ─── Jobs ───────────────────────────────────────────────────────────

/** Jobs of this process, so a look at the progress does not start one twice. */
const running = new Set<string>();

/** Works on a job that was set to running or undoing. Returns at once. */
export function workOn(importId: string): void {
  if (running.has(importId)) return;
  running.add(importId);
  void work(importId)
    .catch((err) => console.error(`[import] ${importId} stopped: ${errorCode(err)}`))
    .finally(() => running.delete(importId));
}

/** The kind of an error without its message, which may quote a row. */
function errorCode(err: unknown): string {
  for (let e = err; e; e = (e as { cause?: unknown }).cause) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string") return code;
  }
  return err instanceof Error ? err.name : "unknown";
}

async function work(importId: string): Promise<void> {
  for (let failures = 0; ; ) {
    // Whoever wrote the last sign of life has the job; a dead one is taken over.
    const [job] = await db
      .update(dataImports)
      .set({ heartbeatAt: new Date() })
      .where(
        and(
          eq(dataImports.id, importId),
          inArray(dataImports.status, ["running", "undoing"]),
          failures > 0
            ? undefined
            : or(
                sql`${dataImports.heartbeatAt} IS NULL`,
                lt(dataImports.heartbeatAt, new Date(Date.now() - DEAD_AFTER_MS)),
              ),
        ),
      )
      .returning();
    if (!job) return;
    try {
      if (job.status === "running") await runImport(job);
      else await runUndo(job);
      return;
    } catch (err) {
      failures++;
      console.error(`[import] ${importId} failed (${failures}): ${errorCode(err)}`);
      if (failures < 3) continue;
      await db
        .update(dataImports)
        .set({ status: job.status === "running" ? "failed" : "done", heartbeatAt: null, finishedAt: new Date() })
        .where(eq(dataImports.id, importId));
      return;
    }
  }
}

/** Jobs whose process is gone. Called by the cron every minute and by the progress route. */
export async function resumeImports(): Promise<number> {
  const dead = await db
    .select({ id: dataImports.id })
    .from(dataImports)
    .where(
      and(
        inArray(dataImports.status, ["running", "undoing"]),
        or(sql`${dataImports.heartbeatAt} IS NULL`, lt(dataImports.heartbeatAt, new Date(Date.now() - DEAD_AFTER_MS))),
      ),
    );
  for (const { id } of dead) workOn(id);
  return dead.length;
}

/** The job as it is now, locked; null when it is somebody else's or over. */
async function lockJob(tx: Tx, job: ImportRow, done: number | null): Promise<ImportRow | null> {
  const [now] = await tx.select().from(dataImports).where(eq(dataImports.id, job.id)).for("update");
  if (!now || now.status !== job.status || (done !== null && now.done !== done)) return null;
  return now;
}

/** Who started it, for the activity log. */
async function startedBy(job: ImportRow): Promise<EventBy> {
  const [user] = job.createdBy
    ? await db
        .select({ id: users.id, firstName: users.firstName, lastName: users.lastName, email: users.email })
        .from(users)
        .where(eq(users.id, job.createdBy))
    : [];
  return user ? { user } : { system: "system" };
}

const people = (n: number) => `${n.toLocaleString("de-DE")} ${n === 1 ? "Gast" : "Gäste"}`;
const bookings = (n: number) => `${n.toLocaleString("de-DE")} ${n === 1 ? "Reservierung" : "Reservierungen"}`;

async function runImport(job: ImportRow): Promise<void> {
  if (!job.file) throw new Error("no file");
  const kind = job.kind as ImportKind;
  // The moment it was started decides what is past, so a job that goes on
  // later still counts the same rows.
  const read = await readRows(readTable(job.file), kind, job.mapping as Mapping, job.startedAt ?? job.createdAt, job.dateOrder);
  const index = await loadIndex(job.restaurantId);
  const size = kind === "reservations" ? RESERVATION_BATCH : GUEST_BATCH;
  await db.update(dataImports).set({ total: read.good.length }).where(eq(dataImports.id, job.id));
  let done = job.done;
  let result = { ...NOTHING_DONE, ...job.result } as ImportResult;
  while (done < read.good.length) {
    const rows = read.good.slice(done, done + size);
    const next = await db.transaction((tx) => importBatch(tx, job, rows, index, done, { ...result }));
    if (!next) return;
    result = next;
    done += rows.length;
    await breathe();
  }
  const by = await startedBy(job);
  await db.transaction(async (tx) => {
    if (!(await lockJob(tx, job, done))) return;
    await tx
      .update(dataImports)
      .set({ status: "done", file: null, heartbeatAt: null, finishedAt: new Date() })
      .where(eq(dataImports.id, job.id));
    await recordEvent(
      by,
      {
        action: "guest.imported",
        restaurantId: job.restaurantId,
        entity: { type: "import", id: job.id },
        summary: `Daten importiert: ${people(result.guestsCreated)} neu, ${people(result.guestsFilled)} ergänzt${
          kind === "reservations" ? `, ${bookings(result.reservationsCreated)}` : ""
        }`,
        meta: result,
      },
      tx,
    );
    await showReservations(tx, job, result.reservationsCreated);
  });
}

/** Open lists and the floor plan load again. */
async function showReservations(tx: Tx, job: ImportRow, changed: number): Promise<void> {
  if (changed === 0) return;
  await recordEvent(
    { system: "system" },
    { action: "reservation.updated", restaurantId: job.restaurantId, audit: false, realtime: { date: null } },
    tx,
  );
}

type Change = typeof dataImportChanges.$inferInsert;
type NewGuest = typeof guests.$inferInsert & KnownGuest;

/** One batch. null: the job is not ours any more. Throws to have it tried again. */
async function importBatch(
  tx: Tx,
  job: ImportRow,
  rows: GoodRow[],
  index: GuestIndex,
  done: number,
  result: ImportResult,
): Promise<ImportResult | null> {
  if (!(await lockJob(tx, job, done))) return null;
  const { restaurantId } = job;
  const now = new Date();

  // The locks of a booking, in its order: the days, then the guests.
  const dates = [...new Set(rows.flatMap((r) => (r.reservation ? [r.reservation.date] : [])))];
  const days = [...new Set(dates.flatMap((d) => adjacentDates(d)))].sort();
  for (const day of days) await tx.execute(bookingLock(restaurantId, day));

  // The guests these rows may belong to, as they are now. By phone number as
  // well: somebody may have booked online since the job read the guests. The
  // last digits are the same in every notation; the index looks closer.
  const phones = [...new Set(rows.map((r) => phoneKey(r.guest.phone).slice(-5)).filter(Boolean))];
  const wanted = [...new Set(rows.map((r) => r.guest.email ?? standInEmail(r)))];
  const ids = [...new Set(rows.flatMap((r) => index.find(r)?.id ?? []))];
  const fresh = await tx
    .select({ ...guestColumns, updatedAt: guests.updatedAt })
    .from(guests)
    .where(
      and(
        eq(guests.restaurantId, restaurantId),
        or(
          inArray(guests.email, wanted),
          ids.length > 0 ? inArray(guests.id, ids) : undefined,
          phones.length > 0
            ? inArray(sql`right(regexp_replace(${guests.phone}, '\\D', '', 'g'), 5)`, phones)
            : undefined,
        ),
      ),
    )
    .orderBy(guests.id)
    .for("no key update");
  const stamps = new Map(fresh.map((g) => [g.id, g.updatedAt]));
  for (const id of ids) if (!stamps.has(id)) index.drop(id);
  for (const guest of fresh) index.put(guest);

  const book = dates.length > 0 ? await DayBook.load(tx, restaurantId, dates, now) : null;
  const created = new Map<string, NewGuest>();
  const filled = new Map<string, { before: KnownGuest; patch: GuestPatch }>();
  const touched = new Set<string>();
  const newReservations: (typeof reservations.$inferInsert)[] = [];

  for (const row of rows) {
    const known = index.find(row);
    const r = row.reservation;
    const there = known && r && book!.existing(known.id, r);
    if (there && there.partySize !== r!.partySize) {
      result.clashes++;
      continue;
    }
    let guest: KnownGuest;
    if (known) {
      const patch = additions(known, row.guest);
      guest = { ...known, ...patch };
      if (Object.keys(patch).length > 0) {
        const mine = created.get(known.id);
        if (mine) Object.assign(mine, patch);
        else {
          const already = filled.get(known.id);
          filled.set(known.id, { before: already?.before ?? known, patch: { ...already?.patch, ...patch } });
        }
      }
      if (!created.has(known.id)) touched.add(known.id);
    } else {
      guest = { id: randomUUID(), ...pickGuest(row), notes: row.guest.notes || null };
      created.set(guest.id, {
        ...guest,
        restaurantId,
        // Which sentence was agreed to is not known (0069).
        ...(row.guest.consentAt ? { marketingConsent: true, marketingConsentAt: row.guest.consentAt } : {}),
        createdAt: now,
        updatedAt: now,
      });
      if (row.guest.consentAt) result.consents++;
      if (index.isAmbiguous(row)) result.possibleDuplicates++;
    }
    index.put(guest);
    if (!r) continue;
    if (there || book!.existing(guest.id, r)) {
      result.reservationsExisting++;
      continue;
    }
    const tableIds = book!.tablesFor(r);
    const values = {
      id: randomUUID(),
      restaurantId,
      guestId: guest.id,
      date: r.date,
      time: r.time,
      partySize: r.partySize,
      durationMinutes: book!.duration(r),
      status: r.status,
      tableId: tableIds[0] ?? null,
      combinedTableIds: tableIds.length > 1 ? tableIds : [],
      occasion: r.occasion,
      notes: r.notes,
      source: "phone" as const,
      // What the row says, not what the guest had or gets from another row.
      phone: row.guest.phone || null,
      reminderSentAt: zonedDateTime(addDaysStr(r.date, -1), r.time),
      // Whether these guests came is kept in the other system, at least for now.
      autoNoShowOff: true,
      createdAt: now,
      updatedAt: now,
    };
    newReservations.push(values);
    book!.add(values);
    result.reservationsCreated++;
    if (r.status === "pending") result.requests++;
    if (tableIds.length === 0) result.withoutTable++;
  }

  const changes: Change[] = [];
  const change = (kind: string, entityId: string, detail: Record<string, unknown> = {}) =>
    changes.push({ importId: job.id, kind, entityId, detail });
  if (created.size > 0) {
    // An address that was taken in this very moment fails here (23505); the
    // batch is tried again and finds that guest.
    await tx.insert(guests).values([...created.values()]);
    for (const id of created.keys()) change("guest", id, { stamp: now.getTime() });
  }
  for (const [id, { before, patch }] of filled) {
    await tx.update(guests).set({ ...patch, updatedAt: now }).where(eq(guests.id, id));
    change("filled", id, {
      stamp: now.getTime(),
      before: stamps.get(id)?.getTime() ?? null,
      fields: filledFields(job.id, before, patch),
    });
  }
  if (newReservations.length > 0) {
    await tx.insert(reservations).values(newReservations);
    for (const r of newReservations) change("reservation", r.id!);
  }
  if (changes.length > 0) await tx.insert(dataImportChanges).values(changes);

  // A guest with rows in several batches is counted by what was done to them.
  result.guestsCreated += created.size;
  result.guestsFilled += filled.size;
  result.guestsUnchanged += touched.size - filled.size;
  await tx
    .update(dataImports)
    .set({ done: done + rows.length, result, heartbeatAt: new Date() })
    .where(eq(dataImports.id, job.id));
  return result;
}

// ─── Undo ───────────────────────────────────────────────────────────

type FilledField = { hash: string; /** Notes: this much was there before. */ keep?: number };

const fingerprint = (importId: string, value: string) =>
  createHash("sha256").update(`${importId}\n${value}`).digest("hex").slice(0, 24);

function filledFields(importId: string, before: KnownGuest, patch: GuestPatch): Record<string, FilledField> {
  const out: Record<string, FilledField> = {};
  for (const [field, value] of Object.entries(patch) as [keyof GuestPatch, string][]) {
    out[field] = { hash: fingerprint(importId, value), ...(field === "notes" ? { keep: before.notes?.length ?? 0 } : {}) };
  }
  return out;
}

type Undone = { patch: GuestPatch; /** Something of the import stays, because it was used since. */ kept: boolean };

/** The empty values the fields had before the import filled them. */
function takenBack(
  importId: string,
  guest: KnownGuest & { accountId: string | null },
  fields: Record<string, FilledField>,
): Undone {
  const patch: GuestPatch = {};
  const ours = (field: keyof GuestPatch) =>
    !!fields[field] && fingerprint(importId, guest[field] ?? "") === fields[field].hash;
  if (ours("firstName")) patch.firstName = "";
  if (ours("lastName")) patch.lastName = "";
  if (ours("notes")) patch.notes = guest.notes!.slice(0, fields.notes.keep ?? 0) || null;
  // The guest signed in with this address since: it is proven to be theirs,
  // and their account would lose the restaurant without it.
  const kept = ours("email") && guest.accountId !== null;
  if (ours("email") && !kept) {
    // Back to the stand-in address made of phone and name.
    const standIn = phoneOnlyGuestEmail(guest.phone ?? "", patch.firstName ?? guest.firstName, patch.lastName ?? guest.lastName);
    if (standIn) patch.email = standIn;
  }
  if (ours("phone")) patch.phone = "";
  return { patch, kept };
}

/**
 * Takes the import back, the last change first. A reservation that was
 * changed since stays, and with it its guest. A guest stays when anything
 * else came to belong to them; a field that was filled is emptied when it
 * still holds what the import wrote. A guest who cannot get the stand-in
 * address back, because a new guest has it, stays as they are.
 */
async function runUndo(job: ImportRow): Promise<void> {
  const { restaurantId } = job;
  let result = { undoneGuests: 0, undoneReservations: 0, keptGuests: 0, keptReservations: 0, ...job.result };
  for (;;) {
    const next = await db.transaction(async (tx) => {
      const locked = await lockJob(tx, job, null);
      if (!locked) return null;
      const batch = await tx
        .select()
        .from(dataImportChanges)
        .where(eq(dataImportChanges.importId, job.id))
        .orderBy(desc(dataImportChanges.id))
        .limit(UNDO_BATCH);
      const now = { ...result };
      const of = (kind: string) => batch.filter((c) => c.kind === kind).map((c) => c.entityId);
      // Guests before reservations, as everywhere (lib/reservation-change.ts).
      const guestIds = [...new Set([...of("guest"), ...of("filled")])];
      const people = guestIds.length
        ? await tx
            .select({ ...guestColumns, accountId: guests.accountId, updatedAt: guests.updatedAt })
            .from(guests)
            .where(and(eq(guests.restaurantId, restaurantId), inArray(guests.id, guestIds)))
            .orderBy(guests.id)
            .for("update")
        : [];
      const byId = new Map(people.map((g) => [g.id, g]));

      const reservationIds = of("reservation");
      if (reservationIds.length > 0) {
        const gone = await tx
          .delete(reservations)
          .where(
            and(
              eq(reservations.restaurantId, restaurantId),
              inArray(reservations.id, reservationIds),
              // The database counts every change (0074).
              eq(reservations.revision, 1),
              notExists(tx.select({ id: loyaltyTransactions.id }).from(loyaltyTransactions).where(eq(loyaltyTransactions.reservationId, reservations.id))),
              notExists(tx.select({ id: resourceBookings.id }).from(resourceBookings).where(eq(resourceBookings.linkedReservationId, reservations.id))),
            ),
          )
          .returning({ id: reservations.id });
        now.undoneReservations += gone.length;
        now.keptReservations += reservationIds.length - gone.length;
      }

      // First what was filled in: a guest the import made was filled later.
      for (const c of batch) {
        const guest = byId.get(c.entityId);
        if (c.kind !== "filled" || !guest) continue;
        const detail = c.detail as { stamp: number; before: number | null; fields: Record<string, FilledField> };
        const { patch, kept } = takenBack(job.id, guest, detail.fields);
        if (patch.email) {
          const [taken] = await tx
            .select({ id: guests.id })
            .from(guests)
            .where(and(eq(guests.restaurantId, restaurantId), eq(guests.email, patch.email), ne(guests.id, guest.id)));
          if (taken) {
            now.keptGuests++;
            continue;
          }
        }
        if (kept) now.keptGuests++;
        const untouched = guest.updatedAt.getTime() === detail.stamp && detail.before;
        const updatedAt = untouched ? new Date(detail.before!) : new Date();
        await tx.update(guests).set({ ...patch, updatedAt }).where(eq(guests.id, guest.id));
        Object.assign(guest, patch, { updatedAt });
      }
      const made = batch.filter((c) => c.kind === "guest" && byId.has(c.entityId));
      const unchanged = made
        .filter((c) => byId.get(c.entityId)!.updatedAt.getTime() === c.detail.stamp)
        .map((c) => c.entityId);
      if (unchanged.length > 0) {
        const gone = await tx
          .delete(guests)
          .where(
            and(
              inArray(guests.id, unchanged),
              sql`${guests.accountId} IS NULL`,
              notExists(tx.select({ id: reservations.id }).from(reservations).where(eq(reservations.guestId, guests.id))),
              notExists(tx.select({ id: resourceBookings.id }).from(resourceBookings).where(eq(resourceBookings.guestId, guests.id))),
              notExists(tx.select({ id: loyaltyCards.id }).from(loyaltyCards).where(eq(loyaltyCards.guestId, guests.id))),
            ),
          )
          .returning({ id: guests.id });
        now.undoneGuests += gone.length;
        now.keptGuests -= gone.length;
      }
      now.keptGuests += made.length;
      if (batch.length > 0) {
        await tx.delete(dataImportChanges).where(
          inArray(
            dataImportChanges.id,
            batch.map((c) => c.id),
          ),
        );
      }
      const over = batch.length < UNDO_BATCH;
      await tx
        .update(dataImports)
        .set({
          result: now,
          done: locked.done + batch.length,
          ...(over ? { status: "undone", heartbeatAt: null, finishedAt: new Date() } : { heartbeatAt: new Date() }),
        })
        .where(eq(dataImports.id, job.id));
      if (over) await showReservations(tx, job, now.undoneReservations);
      return { result: now, over };
    });
    if (!next || next.over) return;
    result = next.result;
    await breathe();
  }
}

// ─── For the routes ─────────────────────────────────────────────────

export async function findImport(restaurantId: string, id: string): Promise<ImportRow | null> {
  if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
  const [row] = await db
    .select()
    .from(dataImports)
    .where(and(eq(dataImports.id, id), eq(dataImports.restaurantId, restaurantId)));
  return row ?? null;
}

const undoableUntil = (row: Pick<ImportRow, "finishedAt">) =>
  row.finishedAt ? new Date(row.finishedAt.getTime() + UNDO_DAYS * 86_400_000) : null;

/** An import as the page shows it. */
export function describeImport(row: Omit<ImportRow, "file">) {
  const until = undoableUntil(row);
  return {
    id: row.id,
    kind: row.kind as ImportKind,
    status: row.status,
    fileName: row.fileName,
    total: row.total,
    done: row.done,
    result: row.result,
    finishedAt: row.finishedAt,
    undoUntil: (row.status === "done" || row.status === "failed") && until && until > new Date() ? until : null,
  };
}
export type DescribedImport = ReturnType<typeof describeImport>;

/** The imports that can still be undone or go on, the newest first. */
export async function listImports(restaurantId: string): Promise<DescribedImport[]> {
  const { file, ...columns } = getTableColumns(dataImports);
  void file; // megabytes nobody asked for
  const rows = await db
    .select(columns)
    .from(dataImports)
    .where(and(eq(dataImports.restaurantId, restaurantId), ne(dataImports.status, "uploaded")))
    .orderBy(desc(dataImports.createdAt))
    .limit(10);
  return rows
    .filter((r) => !r.finishedAt || undoableUntil(r)! > new Date())
    .map(describeImport);
}

/** Starts the import, or goes on with one that failed. false: one is running already. */
export async function startImport(row: ImportRow, total: number): Promise<boolean> {
  return start(row, ["uploaded", "failed"], {
    status: "running",
    total,
    // Going on keeps the moment that decides what is past.
    ...(row.status === "failed" ? {} : { startedAt: new Date() }),
  });
}

/** Starts to take it back. */
export async function startUndo(row: ImportRow): Promise<boolean> {
  const [{ n }] = await db
    .select({ n: count() })
    .from(dataImportChanges)
    .where(eq(dataImportChanges.importId, row.id));
  return start(row, ["done", "failed"], { status: "undoing", total: n, done: 0, file: null });
}

async function start(row: ImportRow, from: string[], set: Partial<typeof dataImports.$inferInsert>): Promise<boolean> {
  try {
    const started = await db
      .update(dataImports)
      .set({ ...set, heartbeatAt: null, finishedAt: null })
      .where(and(eq(dataImports.id, row.id), inArray(dataImports.status, from)))
      .returning({ id: dataImports.id });
    if (started.length === 0) return false;
  } catch (err) {
    // One job per restaurant (data_imports_running_idx).
    if (errorCode(err) === "23505") return false;
    throw err;
  }
  workOn(row.id);
  return true;
}

/** Nightly: files nobody imported, and imports that cannot be undone any more. */
export async function pruneImports(now = new Date()): Promise<number> {
  const day = new Date(now.getTime() - FILE_HOURS * 3_600_000);
  const week = new Date(now.getTime() - UNDO_DAYS * 86_400_000);
  const waiting = await db
    .delete(dataImports)
    .where(and(eq(dataImports.status, "uploaded"), lt(dataImports.createdAt, day)))
    .returning({ id: dataImports.id });
  await db
    .update(dataImports)
    .set({ file: null })
    .where(and(eq(dataImports.status, "failed"), isNotNull(dataImports.file), lt(dataImports.finishedAt, day)));
  const old = await db
    .delete(dataImports)
    .where(and(inArray(dataImports.status, ["done", "failed", "undone"]), lt(dataImports.finishedAt, week)))
    .returning({ id: dataImports.id });
  return waiting.length + old.length;
}
