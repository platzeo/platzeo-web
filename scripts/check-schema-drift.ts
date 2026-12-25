/**
 * Compares the database that the SQL migrations produce with lib/db/schema.ts.
 *
 * Migrations are hand-written (drizzle-kit generate is not used), so nothing
 * else guarantees the two stay in step. Reports missing/extra tables and
 * columns, type and nullability mismatches, and enum value differences.
 *
 *   DATABASE_URL=postgres://... npx tsx scripts/check-schema-drift.ts
 *
 * Exits 1 when drift is found. Read-only.
 */
import postgres from "postgres";
import { is } from "drizzle-orm";
import { PgTable, getTableConfig, PgEnumColumn } from "drizzle-orm/pg-core";
import * as schema from "../lib/db/schema";

/**
 * Taken out of the schema and still in the database: the version before still
 * names them while it runs next to this one during a deploy. The migration
 * that drops them empties this list.
 */
const ABOUT_TO_GO = new Set(["shifts.capacity", "restaurants.capacity_unit", "restaurants.custom_domain"]);

type DbColumn = {
  table_name: string;
  column_name: string;
  data_type: string;
  udt_name: string;
  is_nullable: "YES" | "NO";
  character_maximum_length: number | null;
  column_default: string | null;
};

// Normalise both sides to a comparable type name.
function normaliseDbType(c: DbColumn): string {
  switch (c.data_type) {
    case "character varying":
      return c.character_maximum_length ? `varchar(${c.character_maximum_length})` : "varchar";
    case "timestamp with time zone":
      return "timestamptz";
    case "timestamp without time zone":
      return "timestamp";
    case "time without time zone":
      return "time";
    case "double precision":
      return "double precision";
    case "USER-DEFINED":
      return c.udt_name;
    case "ARRAY":
      return `${c.udt_name.replace(/^_/, "")}[]`;
    default:
      return c.data_type;
  }
}

function normaliseCodeType(sqlType: string): string {
  let t = sqlType.toLowerCase().trim();
  t = t.replace(/^timestamp(\s*\(\d+\))? with time zone$/, "timestamptz");
  t = t.replace(/^timestamp(\s*\(\d+\))?$/, "timestamp");
  t = t.replace(/^time(\s*\(\d+\))?$/, "time");
  t = t.replace(/^serial$/, "integer").replace(/^bigserial$/, "bigint");
  t = t.replace(/^int4\[\]$/, "integer[]");
  t = t.replace(/^numeric\(\d+,\s*\d+\)$/, "numeric");
  return t;
}

const ARRAY_ALIASES: Record<string, string> = {
  "int4[]": "integer[]",
  "varchar[]": "varchar[]",
  "text[]": "text[]",
  "uuid[]": "uuid[]",
};

async function main() {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set");
    process.exit(2);
  }
  const sql = postgres(url, { max: 1, onnotice: () => {} });

  const dbColumns = await sql<DbColumn[]>`
    select table_name, column_name, data_type, udt_name, is_nullable,
           character_maximum_length, column_default
    from information_schema.columns
    where table_schema = 'public'
    order by table_name, ordinal_position`;
  const dbEnums = await sql<{ typname: string; labels: string[] }[]>`
    select t.typname, array_agg(e.enumlabel order by e.enumsortorder) as labels
    from pg_type t join pg_enum e on e.enumtypid = t.oid
    join pg_namespace n on n.oid = t.typnamespace
    where n.nspname = 'public'
    group by t.typname`;
  await sql.end();

  const dbByTable = new Map<string, Map<string, DbColumn>>();
  for (const c of dbColumns) {
    if (!dbByTable.has(c.table_name)) dbByTable.set(c.table_name, new Map());
    dbByTable.get(c.table_name)!.set(c.column_name, c);
  }
  const enumByName = new Map(dbEnums.map((e) => [e.typname, e.labels]));

  const problems: string[] = [];
  const codeTables = new Set<string>();
  const checkedEnums = new Set<string>();

  for (const value of Object.values(schema)) {
    if (!is(value, PgTable)) continue;
    const cfg = getTableConfig(value);
    codeTables.add(cfg.name);
    const dbCols = dbByTable.get(cfg.name);
    if (!dbCols) {
      problems.push(`table ${cfg.name}: in schema.ts but not in the database`);
      continue;
    }
    const codeCols = new Set<string>();
    for (const col of cfg.columns) {
      codeCols.add(col.name);
      const dbCol = dbCols.get(col.name);
      if (!dbCol) {
        problems.push(`column ${cfg.name}.${col.name}: in schema.ts but not in the database`);
        continue;
      }
      const dbType = normaliseDbType(dbCol);
      const rawCode = normaliseCodeType(col.getSQLType());
      const codeType = ARRAY_ALIASES[rawCode] ?? rawCode;
      // An unbounded varchar in code matches any varchar length and vice versa
      // is still drift worth knowing about, so compare exactly.
      if (dbType !== codeType) {
        problems.push(`column ${cfg.name}.${col.name}: type is ${dbType} in the database, ${codeType} in schema.ts`);
      }
      const dbNotNull = dbCol.is_nullable === "NO";
      if (dbNotNull !== col.notNull) {
        problems.push(
          `column ${cfg.name}.${col.name}: ${dbNotNull ? "NOT NULL" : "nullable"} in the database, ${col.notNull ? "notNull" : "nullable"} in schema.ts`,
        );
      }
      // A NOT NULL column that code expects to default but the DB does not
      // default makes every insert that omits it fail.
      if (col.notNull && col.hasDefault && !col.defaultFn && !col.onUpdateFn && dbCol.column_default === null) {
        problems.push(`column ${cfg.name}.${col.name}: schema.ts declares a default, the database has none`);
      }
      if (is(col, PgEnumColumn)) {
        const enumName = col.enum.enumName;
        if (!checkedEnums.has(enumName)) {
          checkedEnums.add(enumName);
          const dbLabels = enumByName.get(enumName);
          const codeLabels = col.enum.enumValues as string[];
          if (!dbLabels) {
            problems.push(`enum ${enumName}: in schema.ts but not in the database`);
          } else {
            const missing = codeLabels.filter((l) => !dbLabels.includes(l));
            const extra = dbLabels.filter((l) => !codeLabels.includes(l));
            if (missing.length) problems.push(`enum ${enumName}: database lacks value(s) ${missing.join(", ")}`);
            if (extra.length) problems.push(`enum ${enumName}: database has extra value(s) ${extra.join(", ")}`);
          }
        }
      }
    }
    for (const name of dbCols.keys()) {
      if (!codeCols.has(name) && !ABOUT_TO_GO.has(`${cfg.name}.${name}`)) {
        problems.push(`column ${cfg.name}.${name}: in the database but not in schema.ts`);
      }
    }
  }

  for (const table of dbByTable.keys()) {
    if (table === "_migrations") continue;
    if (!codeTables.has(table)) problems.push(`table ${table}: in the database but not in schema.ts`);
  }

  if (problems.length === 0) {
    console.log(`No drift: ${codeTables.size} tables match.`);
    return;
  }
  console.log(`${problems.length} difference(s) between the migrated database and schema.ts:`);
  for (const p of problems.sort()) console.log(`  - ${p}`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err);
  process.exit(2);
});
