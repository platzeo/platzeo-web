// The restaurant's own look in the mails its guests get.
//
// Guest mails (confirmation, reminder, cancellation, event and activity
// mails, the loyalty card) come from a restaurant, but looked like platzeo:
// platzeo's logo on top, platzeo's green for the headline, the button and
// the links. Here the rendered mail is given the restaurant's colour and,
// when it has one a mail client can show, its logo with its name.
//
// The templates are not touched: they render the platzeo look, and
// `applyMailBrand` swaps the two things that carry the brand. Whenever
// something is missing or does not match (no restaurant found, no usable
// logo, a colour that is no colour) that part keeps the platzeo look, so a
// mail is never sent half-styled.

import { contrastRatio, isValidHex, mixHex } from "@/lib/booking-styling";
import { restaurantImagePath } from "@/lib/restaurant-image";
import { escapeHtml, escapeUrl } from "@/lib/security";

export interface MailBrand {
  /** The restaurant's id: an uploaded logo must lie in its own folder. */
  restaurantId: string;
  /** Restaurant name, shown next to the logo. */
  name: string;
  /** As stored: a path of this app ("/uploads/…"). */
  logoUrl?: string | null;
  /** `#rrggbb` as stored. */
  primaryColor?: string | null;
}

/** The green of the platzeo look in the templates (`BRAND_GREEN`). */
export const PLATZEO_MAIL_GREEN = "#14422b";
const WHITE = "#ffffff";
/** WCAG AA for normal text; also what white button text needs on the colour. */
const MIN_CONTRAST = 4.5;

/**
 * The restaurant's colour as it is used in a mail: for the headline and the
 * links on white, and under the white text of the button. Both need 4.5:1
 * against white, so a colour that is too light is darkened step by step
 * until it has that (a yellow becomes an olive brown, white a mid grey).
 * `null` for anything that is not `#rrggbb`.
 */
export function mailAccentColor(primary: string | null | undefined): string | null {
  if (!isValidHex(primary)) return null;
  const colour = primary.toLowerCase();
  if (contrastRatio(colour, WHITE) >= MIN_CONTRAST) return colour;
  for (let share = 0.95; share >= 0; share -= 0.05) {
    const darker = mixHex(colour, "#000000", share);
    if (contrastRatio(darker, WHITE) >= MIN_CONTRAST) return darker;
  }
  return "#000000";
}

/**
 * Absolute address of a logo a mail client can show, or `null`.
 *
 * Only a picture the app ships or an upload of this restaurant: the same
 * rule as on the restaurant's pages (lib/restaurant-image.ts), so a mail
 * never makes a guest's mail client fetch from another server, and a row
 * saved before the PUT refused it cannot show another restaurant's logo
 * (S2LP-1, S3CE-03).
 *
 * Not SVG: Gmail, Outlook and most webmailers do not show SVG images. PNG,
 * JPEG, GIF and WebP are let through. Uploaded logos are stored as WebP,
 * which the classic Outlook for Windows does not show, so an uploaded logo
 * is loaded as its PNG copy.
 */
export function mailLogoUrl(
  logoUrl: string | null | undefined,
  baseUrl: string,
  restaurantId: string,
): string | null {
  const path = restaurantImagePath((logoUrl ?? "").trim(), restaurantId);
  if (!path) return null;
  let url: URL;
  try {
    url = new URL(path, baseUrl);
  } catch {
    return null;
  }
  if (!/\.(png|jpe?g|gif|webp)$/i.test(url.pathname)) return null;
  // An uploaded logo is WebP: the mail loads its PNG copy beside it, which
  // the classic Outlook shows too (LG-05, lib/mail-logo-png.ts). The
  // version in the query stays, so a replaced logo gets a new address.
  url.pathname = url.pathname.replace(/^(\/uploads\/[^/]+\/logo)\.webp$/i, "$1.mail.png");
  return url.toString();
}

// The header of the platzeo look, as `header()` in templates.ts renders it:
// a link around the PNG word mark.
const PLATZEO_HEADER = /<a href="[^"]*"[^>]*>\s*<img src="[^"]*\/logos\/platzeo-header\.png"[^>]*\/>\s*<\/a>/;

function brandHeader(name: string, logo: string, accent: string): string {
  // A table, so Outlook keeps logo and name on one line. The name is text,
  // not alt text: while images are blocked, the header still says who writes.
  return `<table cellpadding="0" cellspacing="0" role="presentation"><tr>
    <td style="padding-right:12px;vertical-align:middle;">
      <img src="${escapeUrl(logo)}" alt="" height="44" style="display:block;border:0;outline:none;height:44px;width:auto;max-width:160px;border-radius:6px;" />
    </td>
    <td style="vertical-align:middle;font-size:18px;font-weight:600;line-height:1.3;color:${accent};overflow-wrap:anywhere;">${escapeHtml(name)}</td>
  </tr></table>`;
}

/**
 * The rendered mail with the restaurant's colour and logo. `baseUrl` is the
 * address of this app (logos stored as a path are loaded from it).
 */
export function applyMailBrand(html: string, brand: MailBrand | null | undefined, baseUrl: string): string {
  if (!brand) return html;
  let out = html;
  const accent = mailAccentColor(brand.primaryColor) ?? PLATZEO_MAIL_GREEN;
  if (accent !== PLATZEO_MAIL_GREEN) {
    out = out.replace(new RegExp(PLATZEO_MAIL_GREEN, "gi"), accent);
  }
  const logo = mailLogoUrl(brand.logoUrl, baseUrl, brand.restaurantId);
  const name = brand.name.trim();
  if (logo && name) {
    out = out.replace(PLATZEO_HEADER, () => brandHeader(name, logo, accent));
  }
  return out;
}

/**
 * The brand of the restaurant a mail is sent for, by the restaurant's id.
 *
 * The look does not depend on anything else the restaurant has filled in:
 * a restaurant without a contact e-mail address (every new one, until the
 * owner enters one) still sends its mails in its own colour and with its
 * logo. Without an id, or when no restaurant has it, the mail keeps the
 * platzeo look. Never throws: a mail must not fail over its colours.
 */
export async function loadMailBrand(restaurantId: string | null | undefined): Promise<MailBrand | null> {
  const id = (restaurantId ?? "").trim();
  if (!id) return null;
  try {
    const [{ db }, { restaurants }, { eq }] = await Promise.all([
      import("@/lib/db"),
      import("@/lib/db/schema"),
      import("drizzle-orm"),
    ]);
    const [row] = await db
      .select({ restaurantId: restaurants.id, name: restaurants.name, logoUrl: restaurants.logoUrl, primaryColor: restaurants.primaryColor })
      .from(restaurants)
      .where(eq(restaurants.id, id))
      .limit(1);
    return row ?? null;
  } catch (err) {
    console.error("[email] brand lookup failed:", err);
    return null;
  }
}

/** `html` in the look of the restaurant with this id. */
export async function withRestaurantBrand(
  html: string,
  restaurant: { restaurantId?: string | null },
): Promise<string> {
  const brand = await loadMailBrand(restaurant.restaurantId);
  return applyMailBrand(html, brand, process.env.NEXT_PUBLIC_APP_URL || "https://platzeo.de");
}
