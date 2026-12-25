#!/usr/bin/env node
/**
 * Writes the staff app's API types from the route handlers it calls (SB-21).
 *
 *   node scripts/staff-api-types.mjs                 write ../staff/lib/api-generated.ts
 *   node scripts/staff-api-types.mjs --out <file>    write somewhere else
 *   node scripts/staff-api-types.mjs --check         exit 1 when the file is out of step
 *
 * For every route in ROUTES the TypeScript compiler reads the exported
 * handler and takes:
 *
 * - `response`: the union of what it passes to `Response.json()` on success
 *   (no init, or an init whose `status` is 200 or 201), in the handler and in
 *   the functions of this repository it calls that answer with a Response.
 *   A `Date` becomes `string` and a key whose value may be `undefined`
 *   becomes optional, as `JSON.stringify` does it;
 * - `body`: the input type of the zod schema the handler parses the request
 *   body with (`schema.safeParse(...)` / `schema.parse(...)`), or `never`
 *   when it reads the body by hand.
 *
 * The result is plain types with no import, so the app's type check runs on
 * it without web. `staff/lib/api-contract.ts` holds the app's own types
 * against it, and `staff/e2e/check-api.mjs` fails when a call of the app is
 * missing here or this file is stale.
 */
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const ts = require("typescript");

const WEB_DIR = join(dirname(fileURLToPath(import.meta.url)), "..");
const args = process.argv.slice(2);
const CHECK = args.includes("--check");
const OUT_FILE = args.includes("--out")
  ? resolve(args[args.indexOf("--out") + 1])
  : join(WEB_DIR, "..", "staff", "lib", "api-generated.ts");

/** Every route the staff app calls (lib/api.ts, lib/auth.ts, lib/push.ts). */
export const ROUTES = [
  "GET /api/health",
  "GET /api/admin/dashboard",
  "GET /api/admin/reservations",
  "POST /api/admin/reservations",
  "GET /api/admin/reservations/[id]",
  "PATCH /api/admin/reservations/[id]",
  "GET /api/admin/reservations/upcoming",
  "GET /api/admin/reservations/summary",
  "GET /api/admin/tables",
  "PUT /api/admin/tables/[id]",
  "GET /api/admin/tables/availability",
  "GET /api/admin/areas",
  "GET /api/admin/restaurant",
  "GET /api/admin/tags",
  "GET /api/admin/shifts",
  "GET /api/admin/guests",
  "GET /api/admin/guests/[id]",
  "PUT /api/admin/guests/[id]",
  "POST /api/admin/loyalty/scan",
  "POST /api/admin/loyalty/cards/[id]/adjust",
  "POST /api/admin/loyalty/cards/[id]/redeem",
  "GET /api/admin/loyalty/program",
  "POST /api/admin/vouchers/lookup",
  "POST /api/admin/vouchers/redeem",
  "DELETE /api/admin/vouchers/redeem",
  "GET /api/admin/resources",
  "POST /api/admin/resources",
  "PUT /api/admin/resources/[id]",
  "GET /api/admin/resource-categories",
  "GET /api/admin/resource-bookings",
  "POST /api/admin/resource-bookings",
  "PATCH /api/admin/resource-bookings/[id]",
  "DELETE /api/admin/resource-bookings/[id]",
  "POST /api/admin/staff-app/exchange",
  "GET /api/admin/staff-app/session",
  "DELETE /api/admin/staff-app/session",
  "GET /api/admin/staff-app/push/token",
  "PUT /api/admin/staff-app/push/token",
  "DELETE /api/admin/staff-app/push/token",
  "GET /api/admin/staff-app/push/preferences",
  "PATCH /api/admin/staff-app/push/preferences",
  "GET /api/admin/me",
  "POST /api/admin/events/check-in",
  "GET /api/admin/reservations/[id]/payment",
  "POST /api/admin/reservations/[id]/payment",
  "POST /api/admin/reservations/[id]/accept-offer",
  "POST /api/admin/reservations/[id]/change-request",
  "GET /api/admin/shifts/closures",
  "GET /api/admin/waitlist",
  "DELETE /api/admin/waitlist/[id]",
  "POST /api/admin/waitlist/[id]/offer",
  "DELETE /api/admin/waitlist/[id]/offer",
];

/** app/api/admin/reservations/[id] → the route file (the segment name in brackets is kept). */
function routeFile(path) {
  const file = join(WEB_DIR, "app", ...path.split("/").filter(Boolean), "route.ts");
  if (!existsSync(file)) throw new Error(`no route file for ${path}: ${relative(WEB_DIR, file)}`);
  return file;
}

const configPath = join(WEB_DIR, "tsconfig.json");
const config = ts.parseJsonConfigFileContent(
  ts.readConfigFile(configPath, ts.sys.readFile).config,
  ts.sys,
  WEB_DIR,
);
const files = [...new Set(ROUTES.map((r) => routeFile(r.split(" ")[1])))];
const program = ts.createProgram(files, { ...config.options, noEmit: true, incremental: false });
const checker = program.getTypeChecker();

const ownSource = (sf) => {
  const name = resolve(sf.fileName);
  return name.startsWith(resolve(WEB_DIR) + sep) && !name.includes(`${sep}node_modules${sep}`);
};

// ── Finding what a handler answers ──────────────────────────────────

function exportedHandler(sf, method) {
  let found = null;
  ts.forEachChild(sf, (node) => {
    if (ts.isFunctionDeclaration(node) && node.name?.text === method) found = node;
    if (ts.isVariableStatement(node)) {
      for (const d of node.declarationList.declarations) {
        if (ts.isIdentifier(d.name) && d.name.text === method && d.initializer) found = d.initializer;
      }
    }
  });
  return found;
}

function isResponseJson(call) {
  const e = call.expression;
  return (
    ts.isPropertyAccessExpression(e) &&
    e.name.text === "json" &&
    ts.isIdentifier(e.expression) &&
    (e.expression.text === "Response" || e.expression.text === "NextResponse")
  );
}

/** true: no init, or a literal status 200/201. */
function isSuccess(call) {
  const init = call.arguments[1];
  if (!init) return true;
  if (!ts.isObjectLiteralExpression(init)) return false;
  const status = init.properties.find(
    (p) => ts.isPropertyAssignment(p) && ts.isIdentifier(p.name) && p.name.text === "status",
  );
  if (!status) return true;
  return ts.isNumericLiteral(status.initializer) && ["200", "201"].includes(status.initializer.text);
}

/** The declaration a call goes to, when it is a function of this repository. */
function calledFunction(call) {
  let sym = checker.getSymbolAtLocation(call.expression);
  if (!sym) return null;
  if (sym.flags & ts.SymbolFlags.Alias) sym = checker.getAliasedSymbol(sym);
  const decl = sym.valueDeclaration ?? sym.declarations?.[0];
  if (!decl || !ownSource(decl.getSourceFile())) return null;
  if (ts.isFunctionDeclaration(decl) || ts.isMethodDeclaration(decl)) return decl;
  if (ts.isVariableDeclaration(decl) && decl.initializer && ts.isFunctionLike(decl.initializer)) return decl.initializer;
  return null;
}

function answersWithResponse(fn) {
  const sig = checker.getSignatureFromDeclaration(fn);
  if (!sig) return false;
  const text = checker.typeToString(checker.getReturnTypeOfSignature(sig));
  return /\bResponse\b/.test(text);
}

/** The argument types of every successful Response.json() the handler can reach. */
function successBodies(handler) {
  const bodies = [];
  const seen = new Set();
  const visit = (fn) => {
    if (seen.has(fn)) return;
    seen.add(fn);
    const walk = (node) => {
      if (ts.isCallExpression(node)) {
        if (isResponseJson(node)) {
          if (isSuccess(node) && node.arguments[0]) bodies.push(checker.getTypeAtLocation(node.arguments[0]));
        } else {
          const target = calledFunction(node);
          if (target && answersWithResponse(target)) visit(target);
        }
      }
      ts.forEachChild(node, walk);
    };
    walk(fn);
  };
  visit(handler);
  return bodies;
}

/**
 * The zod input types of the object schemas the handler parses a whole
 * value with (`schema.safeParse(body)`; a parse of one field such as
 * `schema.safeParse(body.status)` is part of a body, not a body).
 */
function bodyTypes(handler) {
  const found = [];
  const walk = (node) => {
    if (
      ts.isCallExpression(node) &&
      ts.isPropertyAccessExpression(node.expression) &&
      ["safeParse", "parse", "safeParseAsync", "parseAsync"].includes(node.expression.name.text) &&
      node.arguments[0] &&
      ts.isIdentifier(node.arguments[0])
    ) {
      const schema = checker.getTypeAtLocation(node.expression.expression);
      const zod = schema.getProperty("_zod");
      const input = zod && checker.getTypeOfSymbol(zod).getProperty("input");
      const type = input && checker.getTypeOfSymbol(input);
      if (type && (type.flags & ts.TypeFlags.Object) !== 0 && !checker.isArrayType(type)) found.push(type);
    }
    ts.forEachChild(node, walk);
  };
  walk(handler);
  return found;
}

// ── Printing a type as plain JSON types ─────────────────────────────

const IDENT = /^[A-Za-z_$][A-Za-z0-9_$]*$/;
const key = (name) => (IDENT.test(name) ? name : JSON.stringify(name));
const pad = (n) => "  ".repeat(n);
const has = (t, f) => (t.flags & f) !== 0;

/**
 * `json`: print what arrives after JSON (Date → string, undefined keys
 * optional). Without it (request bodies) the type is printed as it is.
 */
function print(type, depth, json, stack = []) {
  if (stack.length > 14) return "unknown";
  if (has(type, ts.TypeFlags.Any)) return "any";
  if (has(type, ts.TypeFlags.Unknown)) return "unknown";
  if (has(type, ts.TypeFlags.Never)) return "never";
  if (has(type, ts.TypeFlags.Null)) return "null";
  if (has(type, ts.TypeFlags.Undefined | ts.TypeFlags.Void)) return "undefined";
  if (has(type, ts.TypeFlags.StringLiteral)) return JSON.stringify(type.value);
  if (has(type, ts.TypeFlags.NumberLiteral)) return String(type.value);
  if (has(type, ts.TypeFlags.BooleanLiteral)) return checker.typeToString(type);
  if (has(type, ts.TypeFlags.String | ts.TypeFlags.TemplateLiteral)) return "string";
  if (has(type, ts.TypeFlags.Number)) return "number";
  if (has(type, ts.TypeFlags.Boolean)) return "boolean";
  if (has(type, ts.TypeFlags.BigInt | ts.TypeFlags.BigIntLiteral)) return json ? "never" : "bigint";
  if (has(type, ts.TypeFlags.ESSymbol | ts.TypeFlags.UniqueESSymbol)) return "never";
  if (type.isUnion()) {
    let parts = type.types.map((t) => print(t, depth, json, stack));
    if (parts.includes("true") && parts.includes("false")) {
      parts = parts.filter((p) => p !== "true" && p !== "false");
      parts.push("boolean");
    }
    parts = [...new Set(parts)].sort(unionOrder);
    // A long list of words (the permission keys) gets a name of its own.
    if (parts.length > 12 && parts.every((p) => p.startsWith('"'))) return wordList(parts);
    return parts.length === 1 ? parts[0] : parts.join(" | ");
  }
  if (stack.includes(type)) return "unknown";
  const inner = [...stack, type];
  if (type.symbol?.name === "Date" && !type.isIntersection()) return json ? "string" : "Date";
  if (checker.isArrayType(type)) {
    const el = checker.getTypeArguments(type)[0];
    const s = print(el, depth, json, inner);
    return /[|&{]/.test(s) && (!s.startsWith("{") || el.isUnion()) ? `(${s})[]` : `${s}[]`;
  }
  if (checker.isTupleType(type)) {
    return `[${checker.getTypeArguments(type).map((t) => print(t, depth, json, inner)).join(", ")}]`;
  }
  if (has(type, ts.TypeFlags.Object | ts.TypeFlags.Intersection)) {
    const props = checker.getPropertiesOfType(type);
    const lines = [];
    for (const p of props) {
      const decl = p.valueDeclaration ?? p.declarations?.[0];
      let t = decl ? checker.getTypeOfSymbolAtLocation(p, decl) : checker.getTypeOfSymbol(p);
      if (t.getCallSignatures().length > 0 && json) continue; // functions are dropped by JSON
      let optional = (p.flags & ts.SymbolFlags.Optional) !== 0;
      if (t.isUnion() && t.types.some((m) => has(m, ts.TypeFlags.Undefined | ts.TypeFlags.Void))) {
        const rest = t.types.filter((m) => !has(m, ts.TypeFlags.Undefined | ts.TypeFlags.Void));
        if (json || optional) {
          optional = true;
          t = rest.length === 1 ? rest[0] : { isUnion: () => true, types: rest, flags: ts.TypeFlags.Union };
        }
      } else if (json && has(t, ts.TypeFlags.Undefined)) continue;
      lines.push(`${pad(depth + 1)}${key(p.name)}${optional ? "?" : ""}: ${print(t, depth + 1, json, inner)};`);
    }
    for (const info of checker.getIndexInfosOfType(type)) {
      const k = has(info.keyType, ts.TypeFlags.Number) ? "number" : "string";
      lines.push(`${pad(depth + 1)}[key: ${k}]: ${print(info.type, depth + 1, json, inner)};`);
    }
    if (lines.length === 0) return "{}";
    return `{\n${lines.join("\n")}\n${pad(depth)}}`;
  }
  return checker.typeToString(type);
}

/** Named unions of string literals: printed text → name. */
const wordLists = new Map();
function wordList(parts) {
  const body = parts.join(" | ");
  if (!wordLists.has(body)) wordLists.set(body, `Words${wordLists.size + 1}`);
  return wordLists.get(body);
}

/** Literals and primitives first, objects later, null and undefined last. */
function unionOrder(a, b) {
  const rank = (s) => (s === "undefined" ? 3 : s === "null" ? 2 : s.startsWith("{") ? 1 : 0);
  return rank(a) - rank(b) || (rank(a) === 0 ? a.localeCompare(b) : 0);
}

// ── The file ────────────────────────────────────────────────────────

const out = [];
const problems = [];
for (const route of ROUTES) {
  const [method, path] = route.split(" ");
  const sf = program.getSourceFile(routeFile(path));
  const handler = sf && exportedHandler(sf, method);
  if (!handler) {
    problems.push(`${route}: the route file exports no ${method}`);
    continue;
  }
  const bodies = successBodies(handler);
  let response = "never";
  if (bodies.length > 0) {
    let printed = [...new Set(bodies.map((t) => print(t, 2, true)))];
    // An early `Response.json([])` adds nothing to a list of rows.
    if (printed.length > 1) printed = printed.filter((p) => p !== "never[]");
    response = printed.join(" | ");
  } else if (/new Response\(null/.test(handler.getText())) {
    response = "null";
  }
  if (response === "never") problems.push(`${route}: no successful Response.json() found`);
  const body = [...new Set(bodyTypes(handler).map((t) => print(t, 2, false)))].join(" | ");
  out.push(
    `  ${JSON.stringify(route)}: {\n` +
      `    response: ${response};\n` +
      `    body: ${body || "never"};\n` +
      `  };`,
  );
}

if (problems.length) {
  for (const p of problems) console.error(p);
  process.exit(1);
}

const text =
  `// Generated by web/scripts/staff-api-types.mjs from the route handlers of\n` +
  `// platzeo-web. Do not edit: run \`node scripts/staff-api-types.mjs\` in web.\n` +
  `//\n` +
  `// response: what a successful answer of the route carries after JSON.\n` +
  `// body: the input of the zod schema the route checks its body with\n` +
  `// (never: the route reads its body by hand or takes none).\n` +
  `\n` +
  `/* eslint-disable */\n` +
  [...wordLists].map(([body, name]) => `export type ${name} =\n  | ${body.split(" | ").join("\n  | ")};\n\n`).join("") +
  `export interface ServerRoutes {\n${out.join("\n")}\n}\n\n` +
  `export type RouteKey = keyof ServerRoutes;\n` +
  `export type ResponseOf<K extends RouteKey> = ServerRoutes[K]['response'];\n` +
  `export type BodyOf<K extends RouteKey> = ServerRoutes[K]['body'];\n` +
  `export type Elem<T> = T extends readonly (infer U)[] ? U : never;\n`;

if (CHECK) {
  const current = existsSync(OUT_FILE) ? readFileSync(OUT_FILE, "utf8").replace(/\r\n/g, "\n") : "";
  if (current !== text) {
    console.error(`${OUT_FILE} is out of step with the route handlers: run node scripts/staff-api-types.mjs in web`);
    process.exit(1);
  }
  console.log(`${relative(process.cwd(), OUT_FILE)} matches the route handlers (${ROUTES.length} routes)`);
} else {
  writeFileSync(OUT_FILE, text);
  console.log(`wrote ${OUT_FILE} (${ROUTES.length} routes, ${text.split("\n").length} lines)`);
}
