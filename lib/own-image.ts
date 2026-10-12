// Which image addresses a restaurant's pages may show.
//
// Logo, hero image and share image are files of this app: an upload
// (`/uploads/<restaurant>/logo.webp?v=…`, written by /api/admin/upload) or a
// picture the app ships (`/photos/…`, `/logos/…`). The API used to store any
// string, so `https://other.example/hero.png` made every guest's browser
// fetch from that server, which hands it the guest's IP address, the page
// and the time: the same problem as a remote font or a remote image in the
// custom CSS.

/** Folders of this app that hold such images. */
const OWN_IMAGE_FOLDERS = ["uploads", "photos", "logos"] as const;

// One leading slash, a folder from the list, then plain path characters and
// an optional query (the upload route appends `?v=<version>`). No scheme, no
// `//host`, no backslash (browsers read `/\host` as `//host`), no `%` (so
// nothing is hidden behind an encoding), and nothing that could end the
// `url(…)` or the attribute the address is written into.
const OWN_IMAGE_PATH_RE = new RegExp(
  `^/(?:${OWN_IMAGE_FOLDERS.join("|")})/[A-Za-z0-9._~/-]+(?:\\?[A-Za-z0-9._~=&-]*)?$`,
);

export const OWN_IMAGE_PATH_MAX_LENGTH = 500;

/** True for the address of an image this app serves itself. */
export function isOwnImagePath(value: unknown): value is string {
  if (typeof value !== "string" || value.length > OWN_IMAGE_PATH_MAX_LENGTH) return false;
  if (!OWN_IMAGE_PATH_RE.test(value)) return false;
  const pathname = value.split("?")[0];
  return !pathname.includes("//") && !pathname.split("/").includes("..");
}

/**
 * The address as a page may render it: unchanged when it is an image of this
 * app, otherwise null ("no image"). Pages call this on what is stored, so an
 * address saved before the API refused it is not shown either.
 */
export function ownImagePath(value: unknown): string | null {
  return isOwnImagePath(value) ? value : null;
}

/**
 * What the admin is told when an address is refused: one of another server,
 * or another restaurant's upload on this one (S3CC-2).
 */
export const FOREIGN_IMAGE_MESSAGE =
  "Bitte laden Sie das Bild hier hoch. Verwenden lassen sich nur Bilder, die für dieses Restaurant hochgeladen wurden.";
