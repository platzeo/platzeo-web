// What an embed address asks for: the query parameters of /embed, read the
// same way public/widget.js writes them.

import {
  DARK_SURFACE_VARS,
  LIGHT_SURFACE_VARS,
  contrastRatio,
  normalizeHexInput,
  normalizeThemeMode,
  primaryFillColors,
  type BookingThemeMode,
} from "@/lib/booking-styling";
import type { BookingLang } from "@/lib/booking-i18n";

export type EmbedSearchParams = { [key: string]: string | string[] | undefined };

export interface EmbedOptions {
  widgetId: string;
  theme: BookingThemeMode | null;
  primary: string | null;
  lang: BookingLang | null;
  compact: boolean;
  seamless: boolean;
  activities: boolean;
  events: boolean;
}

/** Longest instance id that is echoed; public/widget.js cuts at the same length. */
export const EMBED_ID_MAX = 64;

/** `sections=activities,events` (or `all`); unknown names are ignored. */
function parseSections(value: string | undefined): { activities: boolean; events: boolean } {
  const names = (value ?? "")
    .toLowerCase()
    .split(/[\s,;+]+/)
    .filter(Boolean);
  const all = names.includes("all");
  return {
    activities: all || names.includes("activities"),
    events: all || names.includes("events"),
  };
}

function first(v: string | string[] | undefined): string | undefined {
  return Array.isArray(v) ? v[0] : v;
}

/** Values are taken in any case: `lang=EN` used to switch the loader's own
 *  texts to English while the form stayed German. */
function word(v: string | string[] | undefined): string {
  return (first(v) ?? "").trim().toLowerCase();
}

function flag(v: string | string[] | undefined): boolean {
  const s = word(v);
  return s === "1" || s === "true" || s === "yes" || s === "on";
}

export function parseEmbedOptions(sp: EmbedSearchParams): EmbedOptions {
  const theme = word(sp.theme);
  const lang = word(sp.lang);
  const id = first(sp.id)?.trim();
  return {
    widgetId: id ? id.slice(0, EMBED_ID_MAX) : "default",
    theme: theme === "light" || theme === "dark" || theme === "auto" ? theme : null,
    primary: normalizeHexInput(first(sp.primary)),
    lang: lang === "de" || lang === "en" ? lang : null,
    compact: flag(sp.compact),
    seamless: flag(sp.seamless),
    ...parseSections(first(sp.sections)),
  };
}

/**
 * The theme override for the shell (null: the restaurant's own setting).
 *
 * A seamless embed is see-through: its text sits on the website's background,
 * and that background does not change with the visitor's device. "auto"
 * (from the address or from the restaurant's setting) used to follow the
 * device there, which put near-white text on a light website for every
 * visitor whose phone is in dark mode. Seamless therefore never follows the
 * device: "auto" means the light theme, and dark has to be asked for
 * (`theme=dark`, or a restaurant whose own theme is dark). public/widget.js
 * asks for it by itself when the page behind the widget is dark.
 */
export function resolveEmbedTheme(
  opts: Pick<EmbedOptions, "theme" | "seamless">,
  restaurantTheme: string | null | undefined,
): BookingThemeMode | null {
  if (!opts.seamless) return opts.theme;
  const wanted = opts.theme ?? normalizeThemeMode(restaurantTheme);
  return wanted === "auto" ? "light" : opts.theme;
}

/** Least contrast a colour from the address needs against the form's surfaces. */
const MIN_PRIMARY_CONTRAST = 1.3;

/**
 * The primary colour from the address, or null when it cannot be told from
 * the background of the form in `theme`: `primary=ffffff` on the light theme
 * gave a white button on a white card and a selected party size that looked
 * like the others. The restaurant's own colour is used then. The bar is low
 * on purpose (a yellow passes); it only stops colours that vanish.
 */
export function usablePrimary(primary: string | null, theme: BookingThemeMode): string | null {
  if (!primary) return null;
  const fill = primaryFillColors(primary).fill;
  const schemes = theme === "auto" ? [LIGHT_SURFACE_VARS, DARK_SURFACE_VARS] : [theme === "dark" ? DARK_SURFACE_VARS : LIGHT_SURFACE_VARS];
  for (const surfaces of schemes) {
    for (const name of ["--color-surface", "--color-surface-container-lowest"]) {
      if (contrastRatio(fill, surfaces[name]) < MIN_PRIMARY_CONTRAST) return null;
    }
  }
  return primary;
}
