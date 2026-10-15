/**
 * Where owners get the staff app: its Google Play listing (MF-09, owner's
 * decision of 2026-10-14).
 *
 * The address is one setting, `STAFF_APP_PLAY_URL`, read on the server at
 * request time (not `NEXT_PUBLIC_*`, so it can be set or changed without a
 * new build). While it is empty, or not an address of Google Play, nothing
 * links to a listing and every text stays as it was: the admin says
 * nothing about the installation, the help article says the file comes
 * from the support.
 */

/** The text of every link to the listing. */
export const PLAY_LINK_TEXT = "Staff-App bei Google Play";

/** The listing's address, or null while there is none (or it is not one of Google Play). */
export function staffAppPlayUrl(value: string | undefined = process.env.STAFF_APP_PLAY_URL): string | null {
  const raw = value?.trim();
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" || url.hostname !== "play.google.com" || url.username || url.password) return null;
  const href = url.toString();
  // It goes into a Markdown link of the help article; brackets would end it.
  if (/[()[\]\s<>]/.test(href)) return null;
  return href;
}

/**
 * The parts of a help article that depend on the listing. The article
 * holds both texts, so the platform's doc editor shows and edits them:
 *
 *   [[mit-google-play]]
 *   Text with the link: [Staff-App bei Google Play]({{google-play-url}})
 *   [[ohne-google-play]]
 *   The text while there is no listing.
 *   [[/google-play]]
 *
 * With an address the first text stays (with the address in it), without
 * one the second. An article without the markers is returned unchanged.
 */
const BLOCK = /\[\[mit-google-play\]\]\r?\n([\s\S]*?)\r?\n\[\[ohne-google-play\]\]\r?\n([\s\S]*?)\r?\n\[\[\/google-play\]\]/g;

export function withPlayListing(body: string, playUrl: string | null): string {
  return body.replace(BLOCK, (_all, withPlay: string, without: string) =>
    playUrl ? withPlay.replaceAll("{{google-play-url}}", playUrl) : without,
  );
}
