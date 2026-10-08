import { createHash } from "crypto";
import {
  addDaysStr,
  dateStrInTz,
  dayOfWeekStr,
  minuteOfDayInTz,
  todayStr,
  zonedDateTime,
} from "../../dates";

/**
 * Deterministic building blocks for the seed: ids, secrets and "random"
 * numbers all derive from labels, so two runs produce the same world.
 */

/** Stable UUID (v5 layout) for a label such as uid("restaurant", "alte-muehle"). */
export function uid(...parts: string[]): string {
  const h = createHash("sha1").update(`platzeo-seed:${parts.join(":")}`).digest();
  h[6] = (h[6] & 0x0f) | 0x50;
  h[8] = (h[8] & 0x3f) | 0x80;
  const hex = h.subarray(0, 16).toString("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function digest(label: string): Buffer {
  return createHash("sha512").update(`platzeo-seed-secret:${label}`).digest();
}

/** base64url string shaped like generateSecureToken(bytes), derived from a label. */
export function fixedToken(label: string, bytes = 32): string {
  return digest(label).subarray(0, bytes).toString("base64url");
}

/** Hex string shaped like randomBytes(bytes).toString("hex"), derived from a label. */
export function fixedHex(label: string, bytes = 32): string {
  return digest(label).subarray(0, bytes).toString("hex");
}

const CROCKFORD = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

/** Crockford base32 chunk shaped like cardNumberSuffix() in lib/loyalty/short-hash.ts. */
export function fixedCrockford(label: string, length: number): string {
  const d = digest(label);
  let out = "";
  for (let i = 0; i < length; i++) out += CROCKFORD[d[i] & 0x1f];
  return out;
}

/** Small seeded PRNG (mulberry32). Same label, same sequence. */
export function rng(label: string): () => number {
  let a = createHash("sha1").update(label).digest().readUInt32LE(0);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function pick<T>(rand: () => number, items: readonly T[]): T {
  return items[Math.floor(rand() * items.length)];
}

/** Picks by weight; `weights[i]` belongs to `items[i]`. */
export function pickWeighted<T>(rand: () => number, items: readonly T[], weights: readonly number[]): T {
  const total = weights.reduce((s, w) => s + w, 0);
  let r = rand() * total;
  for (let i = 0; i < items.length; i++) {
    r -= weights[i];
    if (r < 0) return items[i];
  }
  return items[items.length - 1];
}

export function toMinutes(time: string): number {
  const [h, m] = time.split(":").map(Number);
  return h * 60 + m;
}

export function toTime(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

/**
 * One fixed "now" for the whole run plus date helpers in the restaurant
 * timezone (Europe/Berlin via lib/dates.ts). Every date in the seed is
 * relative to `today`.
 */
export interface Clock {
  now: Date;
  /** Today's YYYY-MM-DD in Berlin. */
  today: string;
  /** Minutes since Berlin midnight at `now`. */
  nowMinutes: number;
  /** YYYY-MM-DD `offset` days from today. */
  day(offset: number): string;
  /** Instant of Berlin wall-clock `time` on the day `offset` days from today. */
  at(offset: number, time: string): Date;
  /** Instant of Berlin wall-clock `time` on `date`. */
  on(date: string, time: string): Date;
  /** Instant `minutes` before now. */
  minutesAgo(minutes: number): Date;
  /** Instant `minutes` after now. */
  inMinutes(minutes: number): Date;
  /** Schema weekday (0 = Monday … 6 = Sunday) of the day `offset` days from today. */
  weekday(offset: number): number;
  /** First day (YYYY-MM-DD) of the current Berlin calendar month. */
  monthStart: string;
  /** Number of days in the current Berlin calendar month. */
  daysInMonth: number;
}

/** Schema weekday (0 = Monday … 6 = Sunday) for a YYYY-MM-DD string. */
export function schemaWeekday(date: string): number {
  const js = dayOfWeekStr(date);
  return js === 0 ? 6 : js - 1;
}

export function createClock(now: Date = new Date()): Clock {
  const today = dateStrInTz(now);
  const [y, m] = today.split("-").map(Number);
  const monthStart = `${today.slice(0, 8)}01`;
  const daysInMonth = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return {
    now,
    today,
    nowMinutes: minuteOfDayInTz(now),
    day: (offset) => addDaysStr(today, offset),
    at: (offset, time) => zonedDateTime(addDaysStr(today, offset), time),
    on: (date, time) => zonedDateTime(date, time),
    minutesAgo: (minutes) => new Date(now.getTime() - minutes * 60_000),
    inMinutes: (minutes) => new Date(now.getTime() + minutes * 60_000),
    weekday: (offset) => schemaWeekday(addDaysStr(today, offset)),
    monthStart,
    daysInMonth,
  };
}

export { addDaysStr, todayStr };
