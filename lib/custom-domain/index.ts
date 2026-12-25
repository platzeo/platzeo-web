/**
 * A restaurant's own name for its booking page: entering it, checking where
 * it points, the server's certificate, and giving it up. The rules are in
 * state.ts, serving is in active.ts and proxy.ts.
 */
import { randomInt } from "node:crypto";
import { domainToUnicode } from "node:url";
import { and, eq, inArray, isNull, lte, or, sql } from "drizzle-orm";
import type { Broken } from "@/lib/cron";
import { db } from "@/lib/db";
import { customDomains, restaurants } from "@/lib/db/schema";
import { sendCustomDomainMail } from "@/lib/email/custom-domain";
import { reportError } from "@/lib/error-report";
import { change, recordEvent, type EventBy } from "@/lib/events";
import { resolveRecipients } from "@/lib/events/mail/settings";
import { refreshServedNames } from "./active";
import { leadsToUs, lookUpDomain, ourAddresses, targetOf, txtNameOf, type DnsVerdict } from "./dns";
import { isBareDomain, nameFamily } from "./name";
import {
  afterCertificate,
  afterDnsCheck,
  LOST_AFTER_MS,
  mailDue,
  nextCheckIn,
  retrySooner,
  troubleOf,
  type CertificateResult,
  type DomainFacts,
  type OwnerMail,
} from "./state";
import type { CustomDomainAnswer } from "./view";

type Tx = Parameters<Parameters<typeof db.transaction>[0]>[0];
type Row = typeof customDomains.$inferSelect;
type DomainView = NonNullable<CustomDomainAnswer["domain"]>;

const current = (restaurantId: string) => and(eq(customDomains.restaurantId, restaurantId), isNull(customDomains.releasedAt));
const currentRow = async (restaurantId: string): Promise<Row | undefined> =>
  (await db.select().from(customDomains).where(current(restaurantId)).limit(1))[0];

// ── For the settings ──────────────────────────────────────────────

/** The DNS entries the restaurant has to make. */
async function recordsOf(row: Row): Promise<DomainView["records"]> {
  if (!isBareDomain(row.name)) return [{ type: "CNAME", name: row.name, value: targetOf(row.targetCode) }];
  const ours = await ourAddresses(row.targetCode);
  return [
    ...ours.v4.map((value) => ({ type: "A" as const, name: row.name, value })),
    ...ours.v6.map((value) => ({ type: "AAAA" as const, name: row.name, value })),
    ...(row.needsTxt ? [{ type: "TXT" as const, name: txtNameOf(row.name), value: row.targetCode }] : []),
  ];
}

function troubleView(row: Row): DomainView["trouble"] {
  const kind = troubleOf(row, new Date());
  if (!kind) return null;
  const at =
    kind === "lost" ? new Date(row.lostAt!.getTime() + LOST_AFTER_MS) : kind === "silent" ? row.silentSince! : row.expiresAt!;
  return { kind, at: at.toISOString() };
}

export async function customDomainAnswer(restaurantId: string): Promise<CustomDomainAnswer> {
  const row = await currentRow(restaurantId);
  if (!row) return { domain: null };
  return {
    domain: {
      name: domainToUnicode(row.name),
      host: row.name,
      state: row.state,
      problem: row.problem,
      detail: row.detail,
      checkedAt: row.checkedAt?.toISOString() ?? null,
      trouble: troubleView(row),
      records: await recordsOf(row),
    },
  };
}

/** The name and its state for the platform's page about a restaurant. */
export async function customDomainOf(restaurantId: string): Promise<{ name: string; state: Row["state"] } | null> {
  const row = await currentRow(restaurantId);
  return row ? { name: domainToUnicode(row.name), state: row.state } : null;
}

// ── Entering and giving up ────────────────────────────────────────

const CODE_LETTERS = "abcdefghijkmnpqrstuvwxyz23456789";
const newCode = () => Array.from({ length: 10 }, () => CODE_LETTERS[randomInt(CODE_LETTERS.length)]).join("");

/** Neither the name nor its www leads to us any more. Null: nobody can say. */
async function familyHasLeft(name: string): Promise<boolean | null> {
  const leads = await Promise.all(nameFamily(name).map(leadsToUs));
  return leads.includes(true) ? false : leads.includes(null) ? null : true;
}

/** Asked before the transaction that gives the name up: DNS may take seconds. */
const mayGo = async (row: Row) => row.state === "waiting" && (await familyHasLeft(row.name)) === true;

/**
 * Gives a name up. One that may lead to us stays, for the links in old mails
 * and so that nobody else takes it while its DNS entry still leads here.
 */
async function release(tx: Tx, row: Row, gone: boolean): Promise<void> {
  if (gone) await tx.delete(customDomains).where(eq(customDomains.name, row.name));
  else {
    await tx
      .update(customDomains)
      .set({ releasedAt: new Date(), nextCheckAt: new Date() })
      .where(eq(customDomains.name, row.name));
  }
}

export type SetDomainResult = "ok" | "taken" | "still_pointing";

export async function setCustomDomain(by: EventBy, restaurantId: string, name: string): Promise<SetDomainResult> {
  const family = nameFamily(name);
  const seen = await currentRow(restaurantId);
  const [pointsToUs, left, seenMayGo] = await Promise.all([leadsToUs(name), familyHasLeft(name), seen ? mayGo(seen) : false]);

  const result = await db.transaction(async (tx): Promise<SetDomainResult> => {
    // Two restaurants that ask for the same name, or for it and its www.
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${`custom-domain:${family[0]}`}))`);
    // Two requests of one restaurant.
    await tx.select({ id: restaurants.id }).from(restaurants).where(eq(restaurants.id, restaurantId)).for("update");

    for (const row of await tx.select().from(customDomains).where(inArray(customDomains.name, family))) {
      if (row.restaurantId === restaurantId) continue;
      if (row.restaurantId && !row.releasedAt) return "taken";
      // Given up by somebody else. As long as it or its www leads to us, the
      // owner has not shown that they want it to lead to another restaurant.
      if (left !== true) return "still_pointing";
      await tx.delete(customDomains).where(eq(customDomains.name, row.name));
    }

    const mine = await tx.select().from(customDomains).where(eq(customDomains.restaurantId, restaurantId));
    const before = mine.find((row) => !row.releasedAt);
    if (before?.name === name) return "ok";
    if (before) await release(tx, before, seenMayGo && before.name === seen?.name);
    await tx
      .insert(customDomains)
      .values({
        name,
        restaurantId,
        targetCode: mine[0]?.targetCode ?? newCode(),
        // Nobody knows for whom the entry was made. A CNAME says it itself.
        needsTxt: isBareDomain(name) && pointsToUs !== false,
      })
      .onConflictDoUpdate({ target: customDomains.name, set: { releasedAt: null, createdAt: new Date() } });
    await recordEvent(
      by,
      {
        action: "settings.domain.updated",
        restaurantId,
        entity: { type: "restaurant", id: restaurantId, label: domainToUnicode(name) },
        changes: change("customDomain", before ? domainToUnicode(before.name) : null, domainToUnicode(name)),
      },
      tx,
    );
    return "ok";
  });
  if (result !== "ok") return result;
  await checkName(name);
  await refreshServedNames();
  return "ok";
}

export async function removeCustomDomain(by: EventBy, restaurantId: string): Promise<void> {
  const seen = await currentRow(restaurantId);
  if (!seen) return;
  const gone = await mayGo(seen);
  await db.transaction(async (tx) => {
    const [row] = await tx.select().from(customDomains).where(eq(customDomains.name, seen.name)).limit(1).for("update");
    if (!row || row.releasedAt || row.restaurantId !== restaurantId) return;
    await release(tx, row, gone && row.state === "waiting");
    await recordEvent(
      by,
      {
        action: "settings.domain.updated",
        restaurantId,
        entity: { type: "restaurant", id: restaurantId, label: domainToUnicode(row.name) },
        changes: change("customDomain", domainToUnicode(row.name), null),
      },
      tx,
    );
  });
  await refreshServedNames();
}

// ── Checking ──────────────────────────────────────────────────────

const lockRow = async (tx: Tx, name: string): Promise<Row | undefined> =>
  (await tx.select().from(customDomains).where(eq(customDomains.name, name)).limit(1).for("update"))[0];

const SUMMARY = {
  waiting: "Eigene Domain zeigt nicht mehr zu Platzeo",
  certificate: "Eigene Domain zeigt zu Platzeo, das Zertifikat wird erstellt",
  active: "Eigene Domain ist aktiv",
};

/** Writes what a check or the server found out. True when the state changed. */
async function store(tx: Tx, row: Row, next: DomainFacts, more: Partial<Row> = {}): Promise<boolean> {
  await tx
    .update(customDomains)
    .set({
      state: next.state,
      needsTxt: next.needsTxt,
      withWww: next.withWww,
      problem: next.problem,
      detail: next.detail,
      lostAt: next.lostAt,
      silentSince: next.silentSince,
      silentMailAt: next.silentMailAt,
      expiresAt: next.expiresAt,
      certificateMailAt: next.certificateMailAt,
      failures: next.failures,
      retryAt: next.retryAt,
      ...more,
    })
    .where(eq(customDomains.name, row.name));
  if (next.state === row.state) return false;
  if (!row.restaurantId || row.releasedAt) return true;
  const label = domainToUnicode(row.name);
  const summary = row.state === "active" && next.state === "certificate" ? "Zertifikat der eigenen Domain ist abgelaufen" : SUMMARY[next.state];
  await recordEvent(
    { system: "system" },
    {
      action: "settings.domain.checked",
      restaurantId: row.restaurantId,
      entity: { type: "restaurant", id: row.restaurantId, label },
      summary: `${summary}: ${label}`,
    },
    tx,
  );
  return true;
}

/** A name that was given up: it goes a day after it and its www have left us. */
async function checkReleased(name: string): Promise<boolean> {
  const left = await familyHasLeft(name);
  return db.transaction(async (tx) => {
    const row = await lockRow(tx, name);
    if (!row || (row.restaurantId && !row.releasedAt)) return false;
    const now = new Date();
    const lostAt = left === null ? row.lostAt : left ? (row.lostAt ?? now) : null;
    if (left && lostAt && now.getTime() - lostAt.getTime() >= LOST_AFTER_MS) {
      await tx.delete(customDomains).where(eq(customDomains.name, name));
      return true;
    }
    const nextCheckAt = new Date(now.getTime() + nextCheckIn({ ...row, releasedAt: row.releasedAt ?? now }, now));
    await tx.update(customDomains).set({ lostAt, nextCheckAt }).where(eq(customDomains.name, name));
    return false;
  });
}

/** Looks at one name now. True when its state changed. */
async function checkName(name: string, asked = false): Promise<boolean> {
  const [seen] = await db.select().from(customDomains).where(eq(customDomains.name, name)).limit(1);
  if (!seen) return false;
  if (!seen.restaurantId || seen.releasedAt) return checkReleased(name);

  const verdict: DnsVerdict = await lookUpDomain(seen);
  const now = new Date();
  const after = afterDnsCheck(seen, verdict, now);
  const mail = mailDue(seen, after, now);
  const told = mail ? await tellOwner(seen.restaurantId, seen.name, mail, after) : false;
  // The mail goes out first: when it cannot be sent, the name stays as it is
  // and the next check tries again.
  if (mail === "lost" && !told) return false;

  return db.transaction(async (tx) => {
    const row = await lockRow(tx, name);
    if (!row || row.releasedAt || row.restaurantId !== seen.restaurantId) return false;
    const checked = afterDnsCheck(row, verdict, now);
    const next = asked ? retrySooner(checked) : checked;
    const answered = verdict.kind !== "unknown" && verdict.kind !== "silent";
    return store(tx, row, next, {
      nextCheckAt: new Date(now.getTime() + nextCheckIn({ ...row, ...next }, now)),
      ...(answered ? { checkedAt: now } : {}),
      ...(told && mail === "silent" ? { silentMailAt: now } : {}),
      ...(told && mail === "certificate" ? { certificateMailAt: now } : {}),
    });
  });
}

async function tellOwner(restaurantId: string, name: string, kind: OwnerMail, facts: DomainFacts): Promise<boolean> {
  const [restaurant] = await db
    .select({ name: restaurants.name })
    .from(restaurants)
    .where(eq(restaurants.id, restaurantId))
    .limit(1);
  // The people who own it: no address chosen, none of the restaurant's.
  const { addresses } = await resolveRecipients(restaurantId, { recipients: [] }, null);
  if (!restaurant || addresses.length === 0) return true;
  return sendCustomDomainMail(addresses, {
    kind,
    restaurantName: restaurant.name,
    domain: domainToUnicode(name),
    caa: facts.problem === "caa",
  });
}

/** The restaurant's own press on "Erneut prüfen". */
export async function checkCustomDomain(restaurantId: string): Promise<void> {
  const row = await currentRow(restaurantId);
  if (!row) return;
  await checkName(row.name, true);
  await refreshServedNames();
}

/**
 * Looks at every name that is due. Runs every minute (job=push of
 * /api/cron/events); returns how many changed their state.
 */
export async function checkDueDomains(limit = 60): Promise<{ changed: number } & Broken> {
  try {
    // Taken for five minutes, so a second process does not ask as well.
    const due = await db
      .update(customDomains)
      .set({ nextCheckAt: sql`now() + interval '5 minutes'` })
      .where(
        inArray(
          customDomains.name,
          db
            .select({ name: customDomains.name })
            .from(customDomains)
            .where(lte(customDomains.nextCheckAt, sql`now()`))
            .orderBy(customDomains.nextCheckAt)
            .limit(limit)
            .for("update", { skipLocked: true }),
        ),
      )
      .returning({ name: customDomains.name });
    if (due.length === 0) return { changed: 0 };
    const changed = await Promise.all(due.map(({ name }) => checkName(name)));
    await refreshServedNames();
    return { changed: changed.filter(Boolean).length };
  } catch (err) {
    reportError(err, { source: "cron", job: "push" });
    return { changed: 0, broken: true };
  }
}

// ── For the server's certificate job ──────────────────────────────

export interface CertificateWish {
  /** Name of the certificate, and what the result is reported under. */
  name: string;
  /** Every name that belongs on it. */
  names: string[];
  state: "certificate" | "active";
  /** The end of the certificate as last reported. */
  expiresAt: string | null;
  /** After a failure: do not try before. */
  retryAt: string | null;
}

/** Names that point to us. Given-up ones that were served are among them: their old links still arrive. */
export async function certificateWishes(): Promise<CertificateWish[]> {
  const rows = await db
    .select()
    .from(customDomains)
    .where(
      or(
        and(isNull(customDomains.releasedAt), inArray(customDomains.state, ["certificate", "active"])),
        and(eq(customDomains.state, "active"), isNull(customDomains.lostAt)),
      ),
    )
    .orderBy(customDomains.name);
  return rows.map((row) => ({
    name: row.name,
    names: row.withWww ? [row.name, `www.${row.name}`] : [row.name],
    state: row.state as CertificateWish["state"],
    expiresAt: row.expiresAt?.toISOString() ?? null,
    retryAt: row.retryAt?.toISOString() ?? null,
  }));
}

/** Leaves the next DNS check where it is: a job that reports often must not keep it from coming. */
export async function reportCertificate(
  name: string,
  result: CertificateResult,
): Promise<{ state: Row["state"]; retryAt: string | null } | null> {
  const next = await db.transaction(async (tx) => {
    const row = await lockRow(tx, name);
    if (!row) return null;
    const facts = afterCertificate(row, result, new Date());
    await store(tx, row, facts);
    return facts;
  });
  if (!next) return null;
  await refreshServedNames();
  return { state: next.state, retryAt: next.retryAt?.toISOString() ?? null };
}
