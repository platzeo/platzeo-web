import { type NextRequest, NextResponse } from "next/server";
import { readFile, stat } from "fs/promises";
import path from "path";
import { ensureMailPng, webpForMailPng } from "@/lib/mail-logo-png";

/**
 * GET /uploads/<restaurantId>/<file>
 *
 * Serves the files of app/api/admin/upload. Only files that were written
 * after the server started come through here: a file that was already on
 * disk at start is served by Next straight from public/, with
 * `Cache-Control: public, max-age=0` and an ETag. This route answers the same
 * way, so an image does not change its caching with the next restart.
 *
 * Caching: the file name never changes (`logo.webp`), so the answer must not
 * be kept without asking. It used to be `immutable` for a year, and a
 * replaced logo stayed the old one. Now every use is revalidated: ETag and
 * Last-Modified, and a 304 without reading the file when nothing changed.
 * The upload route also puts a version into the address it stores, which is
 * what gets a new logo past copies that browsers kept from the old header.
 *
 * SVG: nothing can upload one any more, old files may exist. They are sent
 * as a download with a policy that lets nothing run; an <img> still shows
 * them. The same headers are set in next.config.ts for the files Next
 * serves itself.
 */
const MIME_TYPES: Record<string, string> = {
  ".webp": "image/webp",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".svg": "image/svg+xml",
  // A menu (lib/menu-file.ts).
  ".pdf": "application/pdf",
};

const SVG_HEADERS: Record<string, string> = {
  "Content-Disposition": "attachment",
  "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; sandbox",
  "X-Content-Type-Options": "nosniff",
};

/** The validator Next's own static file handler uses: size and mtime in hex. */
function etagOf(size: number, mtimeMs: number): string {
  return `W/"${size.toString(16)}-${Math.floor(mtimeMs).toString(16)}"`;
}

function notModified(request: NextRequest, etag: string, mtimeMs: number): boolean {
  const ifNoneMatch = request.headers.get("if-none-match");
  if (ifNoneMatch !== null) {
    // Weak comparison: the W/ prefix does not count.
    const bare = (tag: string) => tag.trim().replace(/^W\//, "");
    return ifNoneMatch.trim() === "*" || ifNoneMatch.split(",").some((tag) => bare(tag) === bare(etag));
  }
  const ifModifiedSince = request.headers.get("if-modified-since");
  if (ifModifiedSince !== null) {
    const since = Date.parse(ifModifiedSince);
    // HTTP dates have no milliseconds.
    return !Number.isNaN(since) && Math.floor(mtimeMs / 1000) * 1000 <= since;
  }
  return false;
}

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ path: string[] }> },
) {
  const segments = (await params).path;

  // Prevent path traversal
  if (segments.some((s) => s === ".." || s.includes("/") || s.includes("\\"))) {
    return new NextResponse("Not found", { status: 404 });
  }

  const filePath = path.join(process.cwd(), "public", "uploads", ...segments);
  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext];

  if (!contentType) {
    return new NextResponse("Not found", { status: 404 });
  }

  // The PNG copy of a logo for mails (LG-05): made from the WebP the first
  // time it is asked for, for logos uploaded before uploads wrote it too.
  const webpName = webpForMailPng(segments[segments.length - 1] ?? "");
  if (webpName) {
    try {
      const made = await ensureMailPng(path.join(path.dirname(filePath), webpName), filePath);
      if (!made) return new NextResponse("Not found", { status: 404 });
    } catch {
      return new NextResponse("Not found", { status: 404 });
    }
  }

  try {
    const fileStat = await stat(filePath);
    if (!fileStat.isFile()) return new NextResponse("Not found", { status: 404 });

    const etag = etagOf(fileStat.size, fileStat.mtimeMs);
    const headers: Record<string, string> = {
      "Cache-Control": "public, max-age=0, must-revalidate",
      ETag: etag,
      "Last-Modified": new Date(fileStat.mtimeMs).toUTCString(),
      ...(ext === ".svg" ? SVG_HEADERS : {}),
    };

    if (notModified(request, etag, fileStat.mtimeMs)) {
      return new NextResponse(null, { status: 304, headers });
    }

    const fileBuffer = await readFile(filePath);
    return new NextResponse(fileBuffer, {
      headers: {
        ...headers,
        "Content-Type": contentType,
        "Content-Length": fileBuffer.length.toString(),
      },
    });
  } catch {
    return new NextResponse("Not found", { status: 404 });
  }
}
