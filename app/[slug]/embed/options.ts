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
import type { BookingSelection } from "@/components/booking/booking-form";
import { isDateStr } from "@/lib/dates";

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
  /** A slot to open with (`date`, `time`, `partySize`); null without `date`. */
  selection: BookingSelection | null;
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

/**
 * `date=YYYY-MM-DD&time=HH:MM&partySize=4`: the form opens with that slot
 * chosen, for a link such as a free time on the restaurant's website (the
 * WordPress plugin's availability chips). Without a real date nothing is
 * taken; a time or party size that cannot be one is left out. Whether the
 * slot is free is the form's question (components/booking/booking-form.tsx).
 */
export function parseSelection(sp: EmbedSearchParams): BookingSelection | null {
  const date = word(sp.date);
  if (!isDateStr(date)) return null;
  const time = word(sp.time);
  const party = word(sp.partySize);
  const partySize = /^\d{1,3}$/.test(party) ? Number(party) : NaN;
  return {
    date,
    time: /^([01]\d|2[0-3]):[0-5]\d$/.test(time) ? time : null,
    partySize: Number.isInteger(partySize) && partySize >= 1 ? partySize : null,
  };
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
    selection: parseSelection(sp),
  };
}

/** How an embed is drawn, worked out from its address and the restaurant. */
export interface EmbedLook {
  /** The theme override for the shell (null: the restaurant's own setting). */
  theme: BookingThemeMode | null;
  /** See-through, without card and page padding. */
  seamless: boolean;
  /**
   * Set when the address asks for seamless without saying light or dark:
   * what was drawn without knowing the page behind the frame. "light" is the
   * light theme, see-through; "own" is the restaurant's dark theme with its
   * own background. public/widget.js then tells the frame what is behind it
   * (./embed-bridge.tsx).
   */
  guess: "light" | "own" | null;
}

/**
 * A seamless embed is see-through: its text sits on the website's background,
 * and that background does not change with the visitor's device. "auto"
 * (from the address or from the restaurant's setting) used to follow the
 * device there, which put near-white text on a light website for every
 * visitor whose phone is in dark mode. Seamless therefore never follows the
 * device: "auto" means the light theme, and dark has to be asked for with
 * `theme=dark`. public/widget.js asks for it by itself when the page behind
 * the widget is dark.
 *
 * A restaurant whose own theme is dark used to get that theme see-through
 * when the address named none: near-white text on whatever the website has,
 * which is a light page more often than not. Nobody asked for dark there, so
 * such a frame keeps the dark theme and its own background.
 */
export function resolveEmbedLook(
  opts: Pick<EmbedOptions, "theme" | "seamless">,
  restaurantTheme: string | null | undefined,
): EmbedLook {
  if (!opts.seamless) return { theme: opts.theme, seamless: false, guess: null };
  if (opts.theme === "light" || opts.theme === "dark") return { theme: opts.theme, seamless: true, guess: null };
  if (opts.theme === "auto") return { theme: "light", seamless: true, guess: "light" };
  const own = normalizeThemeMode(restaurantTheme);
  if (own === "dark") return { theme: null, seamless: false, guess: "own" };
  return { theme: own === "auto" ? "light" : null, seamless: true, guess: "light" };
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
