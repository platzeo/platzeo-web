/**
 * Deletes the pictures of a directory entry nobody uses any more. Server only.
 *
 * What the restaurant took out goes at once. A picture that was uploaded and
 * never saved goes with the first save a day later: until then it may stand
 * in a form that is still open.
 */
import { readdir, stat, unlink } from "fs/promises";
import path from "path";
import { and, eq, like } from "drizzle-orm";
import { db } from "@/lib/db";
import { events, resources, type restaurants } from "@/lib/db/schema";

const UNSAVED_MS = 24 * 60 * 60 * 1000;

type Pictures = Pick<
  typeof restaurants.$inferSelect,
  "id" | "directoryImages" | "logoUrl" | "heroImageUrl" | "ogImageUrl"
>;

const fileOf = (url: string) => path.basename(url.split("?")[0]);

export async function deleteUnusedPictures(before: Pictures, after: Pictures): Promise<void> {
  const dir = path.join(process.cwd(), "public", "uploads", after.id, "directory");
  const files = await readdir(dir).catch(() => []);
  if (files.length === 0) return;

  // Any upload of the restaurant may be stored in these places too.
  const here = `/uploads/${after.id}/directory/%`;
  const elsewhere = await Promise.all([
    db.select({ url: events.imageUrl }).from(events).where(and(eq(events.restaurantId, after.id), like(events.imageUrl, here))),
    db.select({ url: resources.imageUrl }).from(resources).where(and(eq(resources.restaurantId, after.id), like(resources.imageUrl, here))),
  ]);
  const used = new Set(
    [
      ...after.directoryImages,
      after.logoUrl,
      after.heroImageUrl,
      after.ogImageUrl,
      ...elsewhere.flat().map((row) => row.url),
    ].flatMap((url) => (url ? [fileOf(url)] : [])),
  );
  const takenOut = new Set(before.directoryImages.map(fileOf));

  for (const name of files) {
    if (used.has(name)) continue;
    const file = path.join(dir, name);
    if (takenOut.has(name) || Date.now() - (await stat(file)).mtimeMs > UNSAVED_MS) await unlink(file);
  }
}
