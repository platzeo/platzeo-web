/**
 * The way of a name, without database and clock:
 *
 *   waiting      no DNS entry yet, or one that leads elsewhere
 *   certificate  points to us, the server gets its certificate
 *   active       guests see the booking page under it
 *
 * Nothing is served before a name was seen pointing to us and the server has
 * reported its certificate. An active name that is in trouble (`troubleOf`)
 * is still served, but guests get no new links to it.
 */
import type { DnsVerdict } from "./dns";

export type DomainState = "waiting" | "certificate" | "active";
/** elsewhere, mixed and txt come from DNS, caa and certificate from the server. */
export type DomainProblem = "elsewhere" | "mixed" | "txt" | "caa" | "certificate";

export interface DomainFacts {
  state: DomainState;
  needsTxt: boolean;
  withWww: boolean;
  problem: DomainProblem | null;
  detail: string | null;
  /** Since when an active name leads elsewhere. */
  lostAt: Date | null;
  /** Since when the DNS servers of an active name do not answer. */
  silentSince: Date | null;
  silentMailAt: Date | null;
  /** End of the certificate the server has. */
  expiresAt: Date | null;
  certificateMailAt: Date | null;
  /** Failed certificates in a row. */
  failures: number;
  /** The server does not try before. */
  retryAt: Date | null;
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** An active name may lead elsewhere, or have no valid certificate, for this long. */
export const LOST_AFTER_MS = DAY;
/** Without an answer from its DNS servers a name gets no new links after this. */
export const SILENT_AFTER_MS = 3 * HOUR;
/** A renewal that keeps failing is the owner's business this long before the end. */
export const EXPIRY_NOTICE_MS = 7 * DAY;

const fromServer = (problem: DomainProblem | null) => problem === "caa" || problem === "certificate";

export type Trouble = "lost" | "expired" | "silent" | "certificate";

export function troubleOf(row: Pick<DomainFacts, "state" | "lostAt" | "silentSince" | "expiresAt" | "problem">, now: Date): Trouble | null {
  if (row.state !== "active") return null;
  const t = now.getTime();
  if (row.lostAt) return "lost";
  if (row.expiresAt && row.expiresAt.getTime() <= t) return "expired";
  if (row.silentSince && t - row.silentSince.getTime() >= SILENT_AFTER_MS) return "silent";
  if (fromServer(row.problem) && row.expiresAt && row.expiresAt.getTime() - t < EXPIRY_NOTICE_MS) return "certificate";
  return null;
}

const FRESH = {
  withWww: false,
  lostAt: null,
  silentSince: null,
  silentMailAt: null,
  expiresAt: null,
  certificateMailAt: null,
  failures: 0,
  retryAt: null,
} as const;

export function afterDnsCheck(row: DomainFacts, verdict: DnsVerdict, now: Date): DomainFacts {
  const next = applyVerdict(row, verdict, now);
  // Without a valid certificate for a day: the server has to get a new one.
  const expired = next.state === "active" && !next.lostAt && next.expiresAt;
  return expired && now.getTime() - expired.getTime() >= LOST_AFTER_MS ? { ...next, state: "certificate" } : next;
}

function applyVerdict(row: DomainFacts, verdict: DnsVerdict, now: Date): DomainFacts {
  if (verdict.kind === "unknown") return row;
  if (verdict.kind === "silent") {
    return row.state === "active" ? { ...row, silentSince: row.silentSince ?? now } : row;
  }
  const answered = { ...row, silentSince: null, silentMailAt: null };
  if (verdict.kind === "ours") {
    const keep = row.state !== "waiting" && fromServer(row.problem);
    return {
      ...answered,
      state: row.state === "waiting" ? "certificate" : row.state,
      needsTxt: false,
      withWww: verdict.withWww ?? row.withWww,
      problem: keep ? row.problem : null,
      detail: keep ? row.detail : null,
      lostAt: null,
    };
  }
  const problem = verdict.kind === "missing" ? null : verdict.kind === "unproven" ? "txt" : verdict.kind;
  const detail = "found" in verdict ? verdict.found.slice(0, 300) : null;
  const waiting: DomainFacts = { ...FRESH, state: "waiting", needsTxt: row.needsTxt, problem, detail };
  if (row.state !== "active") return waiting;
  const lostAt = row.lostAt ?? now;
  return now.getTime() - lostAt.getTime() >= LOST_AFTER_MS ? waiting : { ...answered, problem, detail, lostAt };
}

export type CertificateResult = { ok: true; expiresAt: Date } | { ok: false; error: string };

/**
 * 15 minutes after a first failure, then twice as long each time, up to six
 * hours. Let's Encrypt allows five failures per name and hour.
 */
export const retryDelay = (failures: number) => Math.min(15 * MINUTE * 2 ** (Math.max(1, failures) - 1), 6 * HOUR);

export function afterCertificate(row: DomainFacts, result: CertificateResult, now: Date): DomainFacts {
  // Stopped pointing to us in the meantime: DNS decides first.
  if (row.state === "waiting") return row;
  if (result.ok) {
    return {
      ...row,
      state: "active",
      ...(row.lostAt ? {} : { problem: null, detail: null }),
      expiresAt: result.expiresAt,
      certificateMailAt: null,
      failures: 0,
      retryAt: null,
    };
  }
  const failures = Math.min(row.failures + 1, 100);
  const failed = { ...row, failures, retryAt: new Date(now.getTime() + retryDelay(failures)) };
  if (row.lostAt) return failed;
  return { ...failed, problem: /\bCAA\b/i.test(result.error) ? "caa" : "certificate", detail: result.error.slice(0, 300) };
}

/** The owner has changed something and asks again: 15 minutes after the last failure, not hours. */
export function retrySooner(row: DomainFacts): DomainFacts {
  if (!row.retryAt || row.failures <= 1) return row;
  const failedAt = row.retryAt.getTime() - retryDelay(row.failures);
  return { ...row, failures: 1, retryAt: new Date(failedAt + retryDelay(1)) };
}

export type OwnerMail = "lost" | "silent" | "certificate";

/** What the owner has to be told about, once each time it happens. */
export function mailDue(before: DomainFacts, after: DomainFacts, now: Date): OwnerMail | null {
  if (before.state === "active" && after.state === "waiting") return "lost";
  if (after.state !== "active") return null;
  if (after.silentSince && !after.silentMailAt && now.getTime() - after.silentSince.getTime() >= DAY) return "silent";
  const trouble = troubleOf(after, now);
  return (trouble === "certificate" || trouble === "expired") && !after.certificateMailAt ? "certificate" : null;
}

/** How long until the DNS entry is looked at again by itself. */
export function nextCheckIn(row: { state: DomainState; createdAt: Date; releasedAt: Date | null }, now: Date): number {
  if (row.releasedAt) return 6 * HOUR;
  if (row.state !== "waiting") return 10 * MINUTE;
  return now.getTime() - row.createdAt.getTime() < 2 * DAY ? MINUTE : 15 * MINUTE;
}
