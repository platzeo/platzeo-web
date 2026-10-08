import { readFile } from "fs/promises";
import path from "path";

/**
 * GET /api/oauth/fonts/<file>
 * The two typefaces of the app (Inter, Manrope) for the consent pages.
 *
 * Those pages are plain HTML answers and are also served on the OAuth host,
 * where only /api, /_next and /logos are routed (proxy.ts), so they cannot
 * use the hashed files next/font builds. The files in public/fonts are the
 * same ones, and this route hands them out on every host. No font host is
 * ever asked: it would see the address of everybody who connects a website.
 */
const FILES = new Set([
  "inter-latin.woff2",
  "inter-latin-ext.woff2",
  "manrope-latin.woff2",
  "manrope-latin-ext.woff2",
]);

const cache = new Map<string, Buffer>();

export async function GET(_request: Request, { params }: { params: Promise<{ file: string }> }) {
  const { file } = await params;
  if (!FILES.has(file)) return new Response("Not found", { status: 404 });
  let bytes = cache.get(file);
  if (!bytes) {
    try {
      bytes = await readFile(path.join(process.cwd(), "public", "fonts", file));
    } catch {
      return new Response("Not found", { status: 404 });
    }
    cache.set(file, bytes);
  }
  return new Response(new Uint8Array(bytes), {
    headers: {
      "Content-Type": "font/woff2",
      "Cache-Control": "public, max-age=31536000, immutable",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
