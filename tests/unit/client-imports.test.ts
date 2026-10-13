/**
 * A client component must never import a module that reads the database
 * (finding S2ST-1). `tsc` and eslint do not notice such an import; the
 * production build does, with "Can't resolve 'net'", and by then the shared
 * test server is down. This test follows the imports of every "use client"
 * file and names the chain that reaches the database, in seconds.
 *
 * Type-only imports are not followed: they leave nothing in the bundle.
 */
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";
import { WEB_DIR } from "../../scripts/test-env.mjs";

const SOURCE_DIRS = ["app", "components", "lib"];
/** Modules a browser bundle cannot hold. */
const SERVER_ONLY = ["lib/db/index.ts"];
const EXTENSIONS = ["", ".ts", ".tsx", ".js", ".mjs", "/index.ts", "/index.tsx"];

const rel = (file: string) => relative(WEB_DIR, file).replaceAll("\\", "/");

function sourceFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(path, out);
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith(".d.ts")) out.push(path);
  }
  return out;
}

function resolveImport(from: string, specifier: string): string | null {
  const base = specifier.startsWith("@/")
    ? join(WEB_DIR, specifier.slice(2))
    : specifier.startsWith(".")
      ? resolve(dirname(from), specifier)
      : null;
  if (!base) return null; // a package
  for (const extension of EXTENSIONS) {
    const candidate = base + extension;
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

type Parsed = { directive: "client" | "server" | null; imports: string[] };
const parsed = new Map<string, Parsed>();

/** The directive of a file and the modules it imports for their values. */
function parse(file: string): Parsed {
  const known = parsed.get(file);
  if (known) return known;
  const source = ts.createSourceFile(file, readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  let directive: Parsed["directive"] = null;
  const first = source.statements[0];
  if (first && ts.isExpressionStatement(first) && ts.isStringLiteral(first.expression)) {
    if (first.expression.text === "use client") directive = "client";
    if (first.expression.text === "use server") directive = "server";
  }
  const imports: string[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
      const clause = node.importClause;
      const bindings = clause?.namedBindings;
      const typeOnly =
        clause?.isTypeOnly ||
        (clause && !clause.name && bindings && ts.isNamedImports(bindings) && bindings.elements.length > 0 && bindings.elements.every((e) => e.isTypeOnly));
      if (!typeOnly) imports.push(node.moduleSpecifier.text);
    } else if (ts.isExportDeclaration(node) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier)) {
      if (!node.isTypeOnly) imports.push(node.moduleSpecifier.text);
    } else if (
      ts.isCallExpression(node) &&
      node.expression.kind === ts.SyntaxKind.ImportKeyword &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      imports.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  const result = { directive, imports };
  parsed.set(file, result);
  return result;
}

/** The first chain of imports from `entry` to a server-only module, or null. */
function chainToServerOnly(entry: string): string[] | null {
  const cameFrom = new Map<string, string | null>([[entry, null]]);
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift()!;
    if (SERVER_ONLY.includes(rel(file))) {
      const chain: string[] = [];
      for (let at: string | null = file; at; at = cameFrom.get(at) ?? null) chain.unshift(rel(at));
      return chain;
    }
    const { directive, imports } = parse(file);
    // A server action is called over the network; its code stays on the server.
    if (directive === "server" && file !== entry) continue;
    for (const specifier of imports) {
      const target = resolveImport(file, specifier);
      if (target && !cameFrom.has(target)) {
        cameFrom.set(target, file);
        queue.push(target);
      }
    }
  }
  return null;
}

describe("client components", () => {
  const files = SOURCE_DIRS.flatMap((dir) => sourceFiles(join(WEB_DIR, dir)));
  const clients = files.filter((file) => parse(file).directive === "client");

  it("are found", () => {
    expect(clients.length).toBeGreaterThan(50);
    expect(existsSync(join(WEB_DIR, SERVER_ONLY[0]))).toBe(true);
  });

  // About a second alone; walking every client's imports took 5.6 s in the
  // full parallel run and hit vitest's default 5 s, so it gets its own limit.
  it("never import the database, directly or through another module", { timeout: 60_000 }, () => {
    const offenders: string[] = [];
    for (const client of clients) {
      const chain = chainToServerOnly(client);
      if (chain) offenders.push(chain.join(" -> "));
    }
    expect(offenders).toEqual([]);
  });

  it("the check sees an import chain when there is one", () => {
    // A server module that does import the database, as a control.
    const control = join(WEB_DIR, "lib", "account-retention.ts");
    expect(chainToServerOnly(control)).toEqual(["lib/account-retention.ts", "lib/db/index.ts"]);
  });
});
