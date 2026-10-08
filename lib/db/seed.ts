/**
 * Local test world. Wipes every application table and refills it with a
 * complete, deterministic data set: organisations on every plan, restaurants
 * in every status, users in every role, two fully configured restaurants and
 * reservations around today. Details and every login: .full-pass/LOGINS.md
 * (written by this script when SEED_LOGINS_FILE is set, as local.mjs does).
 *
 *   node scripts/local.mjs seed [--db platzeo_test] [--keep-others]
 *
 * By default every table the seed fills is truncated first. With
 * --keep-others only the seed's own rows (and what hangs off them) are
 * replaced, so rows that somebody else created in the shared database, such
 * as a restaurant from a signup test, survive the refresh.
 *
 * It only runs against the local docker databases (see seed/guard.ts) and
 * deliberately does not read .env, which points at production.
 */
import { spawnSync } from "child_process";
import { existsSync, mkdirSync, writeFileSync } from "fs";
import { dirname, join } from "path";
import bcrypt from "bcryptjs";
import { getTableColumns, getTableName, inArray, sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import type { PgTable } from "drizzle-orm/pg-core";
import postgres from "postgres";
import * as schema from "./schema";
import { seedAudit } from "./seed/audit";
import { seedBilling } from "./seed/billing";
import { buildWorld } from "./seed/build";
import { emptyManifest, emptyRows, TABLES, type Ctx, type Rows, type TableKey } from "./seed/context";
import { databaseUserRoles } from "./seed/db-facts";
import { requireLocalDatabase } from "./seed/guard";
import { seedNotifications } from "./seed/notifications";
import { seedOrganisationOwners } from "./seed/organisation";
import { seedPlatform } from "./seed/platform";
import { seedRoles } from "./seed/roles";
import { renderLogins } from "./seed/logins-doc";
import { createClock, uid } from "./seed/util";
import { GUEST_PASSWORD, STAFF_PASSWORD, userId } from "./seed/world";

// Fixed salt (cost 12, like the app) so the stored hashes are identical
// between runs. Fine here: the passwords are public test fixtures.
const BCRYPT_SALT = "$2b$12$platzeoLocalSeedSalt.u";

/** Bookkeeping of scripts/run-migrations.sh; never truncated. */
const KEEP_TABLES = new Set(["_migrations", "__drizzle_migrations"]);

// local.mjs runs this from web/. Checked before anything is touched.
const WEB_DIR = process.cwd();

const KEEP_OTHERS = process.argv.includes("--keep-others");
const DRAFT_DOC_CATEGORY_ID = uid("doc-category", "entwuerfe");
const DRAFT_DOC_ARTICLE_ID = uid("doc-article", "entwurf");

function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/**
 * INSERT that names only the columns the seed actually sets. Drizzle's own
 * insert lists every column of schema.ts, which fails as soon as schema.ts
 * and the migrated database differ by one column (routine while several
 * people work on migrations). Values go through the column encoders, so
 * jsonb, dates and timestamps are stored exactly as the app stores them.
 */
function insertStatement(table: PgTable, rows: Record<string, unknown>[]): SQL {
  const columns = getTableColumns(table);
  const keys = Object.keys(columns).filter((key) => rows.some((row) => row[key] !== undefined));
  const unknown = [...new Set(rows.flatMap((row) => Object.keys(row)))].filter((key) => !(key in columns));
  if (unknown.length > 0) {
    throw new Error(`${getTableName(table)}: the seed sets columns that schema.ts does not have: ${unknown.join(", ")}`);
  }
  const columnList = sql.join(
    keys.map((key) => sql.identifier(columns[key].name)),
    sql`, `,
  );
  const tuples = rows.map(
    (row) =>
      sql`(${sql.join(
        keys.map((key) => (row[key] === undefined ? sql`default` : sql`${sql.param(row[key], columns[key])}`)),
        sql`, `,
      )})`,
  );
  return sql`insert into ${table} (${columnList}) values ${sql.join(tuples, sql`, `)}`;
}

/**
 * Enum values that no seeded row uses. A warning, not an error: other people
 * add enum values while this seed exists, and it should still run then.
 */
function coverageGaps(rows: Rows, availableRoles: Set<string>): string[] {
  const checks: [string, readonly string[], (string | null | undefined)[]][] = [
    ["platform_plan (organisations)", schema.platformPlanEnum.enumValues, rows.organisations.map((r) => r.plan)],
    ["platform_plan (restaurants)", schema.platformPlanEnum.enumValues, rows.restaurants.map((r) => r.plan)],
    ["restaurant_status", schema.restaurantStatusEnum.enumValues, rows.restaurants.map((r) => r.status)],
    ["user_role", [...availableRoles], rows.users.map((r) => r.role)],
    ["reservation_status", schema.reservationStatusEnum.enumValues, rows.reservations.map((r) => r.status)],
    ["booking_source", schema.bookingSourceEnum.enumValues, rows.reservations.map((r) => r.source)],
    ["confirmation_mode", schema.confirmationModeEnum.enumValues, rows.restaurants.map((r) => r.confirmationMode ?? "instant")],
    ["capacity_unit", schema.capacityUnitEnum.enumValues, rows.restaurants.map((r) => r.capacityUnit ?? "covers")],
    ["table_shape", schema.tableShapeEnum.enumValues, rows.tables.map((r) => r.shape)],
    ["table_size", schema.tableSizeEnum.enumValues, rows.tables.map((r) => r.size)],
    ["loyalty_mode", schema.loyaltyModeEnum.enumValues, rows.loyaltyPrograms.map((r) => r.mode)],
    ["loyalty_card_status", schema.loyaltyCardStatusEnum.enumValues, rows.loyaltyCards.map((r) => r.status)],
    ["loyalty_tx_type", schema.loyaltyTxTypeEnum.enumValues, rows.loyaltyTransactions.map((r) => r.type)],
    ["loyalty_reward_kind", schema.loyaltyRewardKindEnum.enumValues, rows.loyaltyRewards.map((r) => r.kind)],
    ["loyalty_coupon_type", schema.loyaltyCouponTypeEnum.enumValues, rows.loyaltyRewards.map((r) => r.couponType)],
    ["event_signup_status", schema.eventSignupStatusEnum.enumValues, rows.eventSignups.map((r) => r.status)],
    ["resource_price_mode", schema.resourcePriceModeEnum.enumValues, rows.resources.map((r) => r.priceMode)],
    ["resource_booking_status", schema.resourceBookingStatusEnum.enumValues, rows.resourceBookings.map((r) => r.status)],
    ["booking_event_type", schema.bookingEventTypeEnum.enumValues, rows.bookingEvents.map((r) => r.event)],
  ];
  const gaps: string[] = [];
  for (const [name, values, used] of checks) {
    const seen = new Set(used);
    const missing = values.filter((v) => !seen.has(v));
    if (missing.length > 0) gaps.push(`${name}: ${missing.join(", ")}`);
  }
  return gaps;
}

/** Runs the documentation seed (lib/db/seed-docs.ts) against the same database. */
function seedDocs(databaseUrl: string) {
  const res = spawnSync(process.execPath, [join(WEB_DIR, "node_modules", "tsx", "dist", "cli.mjs"), "lib/db/seed-docs.ts"], {
    cwd: WEB_DIR,
    stdio: ["ignore", "ignore", "inherit"],
    // DATABASE_URL is set explicitly, and dotenv never overrides a variable
    // that already exists, so the .env that seed-docs.ts loads cannot redirect it.
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
  if (res.status !== 0) {
    throw new Error(`seed-docs.ts failed with exit code ${res.status}`);
  }
}

async function main() {
  const { databaseUrl, database } = requireLocalDatabase();
  if (!existsSync(join(WEB_DIR, "lib", "db", "seed-docs.ts"))) {
    throw new Error("Run the seed from the web/ directory (node scripts/local.mjs seed).");
  }

  const client = postgres(databaseUrl, { max: 1, onnotice: () => {} });
  const db = drizzle(client, { schema });

  const clock = createClock();
  const ctx: Ctx = {
    clock,
    rows: emptyRows(),
    manifest: emptyManifest(),
    availableRoles: await databaseUserRoles(client),
    staffPasswordHash: bcrypt.hashSync(STAFF_PASSWORD, BCRYPT_SALT),
    guestPasswordHash: bcrypt.hashSync(GUEST_PASSWORD, BCRYPT_SALT),
    // What the signup and invite routes store until the invitee picks a password.
    unusablePasswordHash: bcrypt.hashSync(uid("unusable-password"), BCRYPT_SALT),
  };

  console.log(`Seeding ${database} (Berlin date ${clock.today})${KEEP_OTHERS ? ", keeping rows that are not part of the seed" : ""} …`);
  buildWorld(ctx);
  seedBilling(ctx);
  seedOrganisationOwners(ctx);
  seedRoles(ctx);
  seedPlatform(ctx);
  seedAudit(ctx);
  seedNotifications(ctx);
  const uncovered = coverageGaps(ctx.rows, ctx.availableRoles);

  const existing = await client<{ name: string }[]>`
    SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`;
  const appTables = existing.map((t) => t.name).filter((name) => !KEEP_TABLES.has(name));

  const keys = Object.keys(TABLES) as TableKey[];
  const known = new Set<string>(keys.map((key) => getTableName(TABLES[key])));
  const notMigrated = [...known].filter((name) => !appTables.includes(name));
  if (notMigrated.length > 0) {
    throw new Error(`The database lacks tables the seed fills: ${notMigrated.join(", ")}. Run: node scripts/local.mjs migrate`);
  }

  const ids = <T extends { id?: string }>(rows: T[]) => rows.map((r) => r.id!);

  // One transaction: a failure leaves the previous contents untouched.
  await db.transaction(async (tx) => {
    if (KEEP_OTHERS) {
      // Remove only what a previous seed run created. Everything a restaurant,
      // user or guest account owns goes with it through ON DELETE CASCADE.
      await tx.delete(schema.restaurants).where(inArray(schema.restaurants.id, ids(ctx.rows.restaurants)));
      await tx.delete(schema.users).where(inArray(schema.users.id, ids(ctx.rows.users)));
      await tx.delete(schema.guestAccounts).where(inArray(schema.guestAccounts.id, ids(ctx.rows.guestAccounts)));
      await tx.delete(schema.organisations).where(inArray(schema.organisations.id, ids(ctx.rows.organisations)));
      await tx.delete(schema.oauthClients).where(
        inArray(
          schema.oauthClients.clientId,
          ctx.rows.oauthClients.map((c) => c.clientId),
        ),
      );
      await tx.delete(schema.stripeEvents).where(
        inArray(
          schema.stripeEvents.id,
          ctx.rows.stripeEvents.map((e) => e.id),
        ),
      );
      await tx.delete(schema.docArticles).where(inArray(schema.docArticles.id, [DRAFT_DOC_ARTICLE_ID]));
      await tx.delete(schema.docCategories).where(inArray(schema.docCategories.id, [DRAFT_DOC_CATEGORY_ID]));
      // The audit log has no foreign keys; seeded entries carry a mark (seed/audit.ts).
      await tx.execute(sql`DELETE FROM audit_log WHERE meta->>'seed' = 'true'`);
    } else {
      // CASCADE also empties tables the seed does not know yet but that hang
      // off these by foreign key. Tables without such a link (reference data
      // a migration filled) are left alone.
      await tx.execute(sql.raw(`TRUNCATE TABLE ${[...known].map((name) => `"${name}"`).join(", ")} RESTART IDENTITY CASCADE`));
    }
    for (const key of keys) {
      const rows = ctx.rows[key] as Record<string, unknown>[];
      // Stay far below the 65535 bind parameters of one statement.
      for (const part of chunk(rows, 250)) {
        await tx.execute(insertStatement(TABLES[key] as PgTable, part));
      }
    }
  });

  seedDocs(databaseUrl);

  // A draft category with a draft article, for the publish/unpublish paths
  // of the documentation editor. The published content comes from seed-docs.ts.
  await db.execute(
    insertStatement(schema.docCategories, [
      {
        id: DRAFT_DOC_CATEGORY_ID,
        slug: "entwuerfe-lokal",
        title: "Entwürfe (nur lokal)",
        description: "Unveröffentlichte Kategorie aus dem lokalen Seed.",
        icon: "FileText",
        sortOrder: 99,
        published: false,
      },
    ]),
  );
  await db.execute(
    insertStatement(schema.docArticles, [
      {
        id: DRAFT_DOC_ARTICLE_ID,
        categoryId: DRAFT_DOC_CATEGORY_ID,
        slug: "entwurf-lokal",
        title: "Unveröffentlichter Entwurf",
        summary: "Darf auf /dokumentation nicht erscheinen.",
        body: "# Entwurf\n\nDieser Artikel ist nicht veröffentlicht.",
        sortOrder: 0,
        published: false,
        updatedBy: userId("admin"),
      },
    ]),
  );

  const counts: [string, number][] = [];
  for (const name of appTables) {
    const [row] = await client<{ n: number }[]>`SELECT count(*)::int AS n FROM ${client(name)}`;
    counts.push([name, row.n]);
  }

  for (const [name, n] of counts) console.log(`  ${name.padEnd(38)} ${String(n).padStart(6)}`);
  console.log(`  ${"total".padEnd(38)} ${String(counts.reduce((sum, [, n]) => sum + n, 0)).padStart(6)}`);

  // Tables that exist in the database but that this seed has no data for.
  const unknownTables = counts.filter(([name]) => !known.has(name));
  if (unknownTables.length > 0) {
    const list = unknownTables.map(([name, n]) => `${name} (${n} rows)`).join(", ");
    console.warn(`Not seeded, the seed has no data for these tables yet: ${list}. Add them to TABLES in lib/db/seed/context.ts.`);
    ctx.manifest.gaps.push(`Tables the seed does not fill: ${list}.`);
  }
  if (uncovered.length > 0) {
    console.warn(`Enum values without a seeded row:\n  ${uncovered.join("\n  ")}`);
    ctx.manifest.gaps.push(...uncovered.map((gap) => `No seeded row for ${gap}.`));
  }

  const loginsFile = process.env.SEED_LOGINS_FILE;
  if (loginsFile) {
    mkdirSync(dirname(loginsFile), { recursive: true });
    writeFileSync(loginsFile, renderLogins(ctx.manifest, { today: clock.today, seededAt: clock.now, counts, keptOthers: KEEP_OTHERS }), "utf8");
    console.log(`Logins and stable ids: ${loginsFile}`);
  }

  await client.end();

  const empty = counts.filter(([name, n]) => n === 0 && known.has(name)).map(([name]) => name);
  if (empty.length > 0) {
    console.error(`Seed finished, but these tables should have rows and are empty: ${empty.join(", ")}`);
    process.exit(1);
  }
  console.log(`Seed complete. Staff password: ${STAFF_PASSWORD} · guest password: ${GUEST_PASSWORD}`);
}

main().catch((err) => {
  console.error("Seed failed:", err);
  process.exit(1);
});
