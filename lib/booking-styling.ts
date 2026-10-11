// Builds the scoped CSS string for the public booking page from the
// restaurant's design settings (colours, font, corner radius, button style,
// custom CSS). Used by /[slug]/page.tsx, the embed, the manage and verify
// pages and the admin preview.

/**
 * The fonts the design settings offer. Nothing else is ever written to a
 * page. The files are served by this app: Inter through next/font in the
 * root layout, the others from components/booking/fonts (declared in
 * booking-fonts.css). A booking page or an embed on a restaurant's website
 * must not send its visitors' IP addresses to a font host.
 */
export const BOOKING_FONTS: readonly string[] = [
  "Inter",
  "DM Sans",
  "Playfair Display",
  "Lora",
  "Space Grotesk",
];

export function isBookingFont(value: unknown): value is string {
  return typeof value === "string" && BOOKING_FONTS.includes(value);
}

export const CUSTOM_CSS_MAX_LENGTH = 20_000;

// Constructs that must never appear in restaurant-supplied CSS. The CSS is
// injected via <style dangerouslySetInnerHTML>, so anything that could close
// the style element, pull in remote stylesheets or (in legacy engines) run
// script is rejected outright. Backslashes are banned too so none of these
// tokens can be smuggled in via CSS escape sequences (e.g. `\3c` for `<`).
// `>` is allowed: it is the child combinator (`ul > li`) and cannot end the
// element without a `<` before it (TT-007).
const BANNED_CSS_PATTERNS: RegExp[] = [
  /</,
  /\\/,
  /<\/style/i,
  /@import\b/i,
  /@charset\b/i,
  /expression\s*\(/i,
  /javascript\s*:/i,
  /vbscript\s*:/i,
  /-moz-binding\s*:/i,
  /\bbehavior\s*:/i,
];

const CSS_URL_RE = /url\(\s*(['"]?)([\s\S]*?)\1\s*\)/gi;
const URL_SCHEME_RE = /^[a-z][a-z0-9+.-]*:/i;

/**
 * Where an address in the CSS would be loaded from: "own" for a path of this
 * app or an inline `data:image`, "foreign" for another server (`http:`,
 * `https:` or `//host`), "scheme" for any other scheme.
 */
type CssAddress = "own" | "foreign" | "scheme";

function classifyCssAddress(raw: string): CssAddress {
  // A browser drops tabs and line breaks anywhere in a URL, and spaces and
  // control characters around it, before it looks for the scheme. So
  // `java<tab>script:` is a scheme and ` //host` is another server.
  let target = raw.replace(/[\t\n\r\f]/g, "");
  let from = 0;
  let to = target.length;
  while (from < to && target.charCodeAt(from) <= 0x20) from++;
  while (to > from && target.charCodeAt(to - 1) <= 0x20) to--;
  target = target.slice(from, to);
  if (/^data:image\//i.test(target)) return "own";
  if (/^https?:/i.test(target) || target.startsWith("//")) return "foreign";
  return URL_SCHEME_RE.test(target) ? "scheme" : "own";
}

const FOREIGN_ADDRESS =
  "Im CSS sind nur eigene Bilder und Schriften erlaubt (ein Pfad wie /uploads/… oder data:image), keine Adressen anderer Server. Das gilt auch für image-set(), image() und @font-face.";

/**
 * What is wrong with restaurant-supplied custom CSS, as a German sentence for
 * the admin, or null when it is acceptable (empty counts as acceptable).
 * Refuses:
 *   - `<` anywhere, comments included (and therefore `</style>`), and
 *     backslash escapes. `>` is the child combinator and is fine.
 *   - `@import`, `expression(`, `javascript:` and similar legacy vectors
 *   - every address of another server, however it is written: in `url(…)`
 *     and as a plain string, which `image-set()`, `image()` and `src()` take
 *     without `url()`. A guest's browser would fetch it and hand the guest's
 *     IP address to that server, the same problem as a remote font.
 *   - `url(...)` with a scheme other than `data:image/…`
 *   - unbalanced braces or a `}` that would escape the scoping wrapper
 */
export function customCssProblem(css: string | null | undefined): string | null {
  if (typeof css !== "string" || !css.trim()) return null;
  if (css.length > CUSTOM_CSS_MAX_LENGTH) {
    return `Das CSS ist zu lang (höchstens ${CUSTOM_CSS_MAX_LENGTH.toLocaleString("de-DE")} Zeichen).`;
  }

  // Check against a comment-stripped copy so `@im/**/port`-style splitting
  // cannot hide a banned token. Comments are found the way a browser finds
  // them: a `/*` inside a string is text, not a comment. A regex strip got
  // that wrong and let `content: "/*"; } body { … } .x { content: "*/"` hide
  // the closing brace.
  const scanned = scanCss(css);
  if (!scanned) {
    return "Im CSS ist ein Kommentar, ein Text in Anführungszeichen oder ein url(…) nicht geschlossen.";
  }
  const { stripped, structure } = scanned;

  // Looked for in the text as written, not in the copy without comments:
  // the HTML parser knows no CSS comments, so `/* </style> */` closes the
  // style element all the same and whatever follows runs as markup (S3GD-1).
  if (css.includes("<")) return "Das Zeichen < ist im CSS nicht erlaubt.";
  if (/\\/.test(stripped)) return "Der umgekehrte Schrägstrich ist im CSS nicht erlaubt.";
  if (/@import\b/i.test(stripped) || /@charset\b/i.test(stripped)) {
    return "@import und @charset sind im CSS nicht erlaubt.";
  }
  for (const re of BANNED_CSS_PATTERNS) {
    if (re.test(stripped)) {
      return "Das CSS enthält eine nicht erlaubte Anweisung (zum Beispiel javascript: oder expression()).";
    }
  }

  if (scanned.foreign > 0) return FOREIGN_ADDRESS;
  if (scanned.otherScheme) {
    return "In url(…) sind nur eigene Bilder erlaubt (ein Pfad wie /uploads/… oder data:image).";
  }
  // Second net, on the text without comments: `url/**/(https://…)` is not a
  // URL for a browser, but nothing is lost by refusing what reads like one.
  for (const match of stripped.matchAll(CSS_URL_RE)) {
    const kind = classifyCssAddress(match[2]);
    if (kind === "foreign") return FOREIGN_ADDRESS;
    if (kind === "scheme") {
      return "In url(…) sind nur eigene Bilder erlaubt (ein Pfad wie /uploads/… oder data:image).";
    }
  }

  // Braces must balance and the depth may never drop below zero, otherwise a
  // stray `}` would close the `.scope { … }` wrapper and let rules leak out.
  // Counted without string contents: a brace inside a string is harmless.
  let depth = 0;
  for (const ch of structure) {
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth < 0) {
        return "Im CSS steht eine schließende Klammer } ohne passende öffnende. Erlaubt sind Deklarationen und verschachtelte Regeln.";
      }
    }
  }
  if (depth !== 0) return "Im CSS fehlt mindestens eine schließende Klammer }.";

  return null;
}

/**
 * The custom CSS as it may be written into a page. Acceptable CSS comes back
 * unchanged. Addresses of other servers are emptied (`url("")`, `""`), so the
 * rule that carried one paints nothing and the rest of the restaurant's CSS
 * keeps working: nothing a guest's browser would fetch from another server
 * is ever rendered, also not from CSS that was stored before saving refused
 * it. Anything else that is wrong gives "" (the caller treats that as "no
 * custom CSS").
 */
export function sanitizeCustomCss(css: string | null | undefined): string {
  if (typeof css !== "string" || !css.trim()) return "";
  if (css.length > CUSTOM_CSS_MAX_LENGTH) return "";
  const scanned = scanCss(css);
  if (!scanned) return "";
  return customCssProblem(scanned.cleaned) === null ? scanned.cleaned : "";
}

interface ScannedCss {
  /** The text without comments. */
  stripped: string;
  /** The text without comments and string contents. */
  structure: string;
  /** How many addresses of other servers the CSS names. */
  foreign: number;
  /** An unquoted `url(…)` with a scheme that is neither http(s) nor data:image. */
  otherScheme: boolean;
  /** The input with every address of another server emptied. */
  cleaned: string;
}

/**
 * Walks the CSS the way a browser's tokenizer does, as far as it matters
 * here: comments, strings and unquoted `url(…)` are units, everything else
 * is structure. Returns null when a string, a comment or a `url(` is not
 * closed.
 *
 * Every string is looked at as an address, not only those inside `url()`:
 * `image-set("https://…" 1x)`, `image("…")` and `src("…")` load a plain
 * string, and a custom property can carry one to any of them. Strings inside
 * square brackets are left alone: there they are the value of an attribute
 * selector (`a[href^="https://"]`), which loads nothing, and no function
 * that loads something accepts a bracket block.
 */
function scanCss(css: string): ScannedCss | null {
  let stripped = "";
  let structure = "";
  let cleaned = "";
  let foreign = 0;
  let otherScheme = false;
  let brackets = 0;
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) return null;
      cleaned += css.slice(i, end + 2);
      i = end + 2;
      continue;
    }
    if (ch === '"' || ch === "'") {
      let j = i + 1;
      // Backslashes are banned outright, so there are no escaped quotes. A
      // line break ends a CSS string with an error in the browser; refuse it.
      while (j < css.length && css[j] !== ch) {
        if (css[j] === "\n" || css[j] === "\r" || css[j] === "\f") return null;
        j++;
      }
      if (j >= css.length) return null;
      const text = css.slice(i, j + 1);
      const isForeign = brackets === 0 && classifyCssAddress(css.slice(i + 1, j)) === "foreign";
      if (isForeign) foreign++;
      stripped += text;
      structure += ch + ch;
      cleaned += isForeign ? ch + ch : text;
      i = j + 1;
      continue;
    }
    // `url(` followed by anything but a quote is one token up to the next
    // `)`: no comments and no strings inside. (With a quote it is a function
    // around a string, which the branch above reads.)
    if ((ch === "u" || ch === "U") && css.slice(i, i + 4).toLowerCase() === "url(") {
      let k = i + 4;
      while (k < css.length && /\s/.test(css[k])) k++;
      if (css[k] !== '"' && css[k] !== "'") {
        const end = css.indexOf(")", k);
        if (end === -1) return null;
        const kind = classifyCssAddress(css.slice(k, end));
        if (kind === "foreign") foreign++;
        if (kind === "scheme") otherScheme = true;
        const text = css.slice(i, end + 1);
        stripped += text;
        structure += text;
        cleaned += kind === "foreign" ? `${css.slice(i, i + 4)}"")` : text;
        i = end + 1;
        continue;
      }
    }
    if (ch === "[") brackets++;
    else if (ch === "]") brackets = Math.max(0, brackets - 1);
    stripped += ch;
    structure += ch;
    cleaned += ch;
    i++;
  }
  return { stripped, structure, foreign, otherScheme, cleaned };
}

// Light-mode surface vars. These mirror the `@theme` defaults in
// app/globals.css exactly, so applying them is a no-op on the public page and
// only matters where the booking shell is rendered inside other chrome (admin
// preview) or as the base for the "auto" theme's media query.
export const LIGHT_SURFACE_VARS: Record<string, string> = {
  "--color-surface": "#f7f9fb",
  "--color-surface-dim": "#e0e6ea",
  "--color-surface-bright": "#ffffff",
  "--color-surface-container-lowest": "#ffffff",
  "--color-surface-container-low": "#f0f4f7",
  "--color-surface-container": "#e8ecef",
  "--color-surface-container-high": "#dde3e8",
  "--color-surface-container-highest": "#d1d8de",
  "--color-on-surface": "#191c1e",
  "--color-on-surface-variant": "#3f484f",
  "--color-outline": "#6f797f",
  "--color-outline-variant": "#bec8cf",
  "--color-error": "#ba1a1a",
  "--color-error-container": "#ffdad6",
  "--color-on-error-container": "#410002",
};

// Surface CSS-variable overrides for dark mode. Shared by the public page,
// the embed, and the admin preview so the three stay in sync, and reused for
// the `prefers-color-scheme` media query when themeMode is "auto".
export const DARK_SURFACE_VARS: Record<string, string> = {
  "--color-surface": "#121517",
  "--color-surface-dim": "#0e1012",
  "--color-surface-bright": "#1e2528",
  "--color-surface-container-lowest": "#0e1012",
  "--color-surface-container-low": "#191c1e",
  "--color-surface-container": "#1e2528",
  "--color-surface-container-high": "#282e32",
  "--color-surface-container-highest": "#333a3f",
  "--color-on-surface": "#e0e3e5",
  "--color-on-surface-variant": "#bec3c8",
  "--color-outline": "#8c9196",
  "--color-outline-variant": "#3f484f",
  // The light theme's error red has 2.9:1 on these surfaces.
  "--color-error": "#ffb4ab",
  "--color-error-container": "#93000a",
  "--color-on-error-container": "#ffdad6",
};

/* ── Colour helpers ──────────────────────────────────────────────────────── */

export const DEFAULT_PRIMARY_COLOR = "#14422b";

const HEX6_RE = /^#[0-9a-fA-F]{6}$/;

/** True for a `#rrggbb` string (case-insensitive). Shared by the admin, the
 *  update schema and the shell so an invalid value never reaches the CSS. */
export function isValidHex(v: unknown): v is string {
  return typeof v === "string" && HEX6_RE.test(v);
}

/** Normalise user/URL input (`14422b`, `#14422B`, `%2314422b`) to `#rrggbb`
 *  or return null when it is not a 6-digit hex colour. */
export function normalizeHexInput(raw: string | null | undefined): string | null {
  if (typeof raw !== "string") return null;
  let v = raw.trim();
  try {
    v = decodeURIComponent(v);
  } catch {
    /* keep raw */
  }
  if (!v.startsWith("#")) v = `#${v}`;
  return isValidHex(v) ? v.toLowerCase() : null;
}

/** Parse hex to [r, g, b] */
export function hexToRgb(hex: string): [number, number, number] {
  const h = hex.replace("#", "");
  return [
    parseInt(h.substring(0, 2), 16),
    parseInt(h.substring(2, 4), 16),
    parseInt(h.substring(4, 6), 16),
  ];
}

function rgbToHex(r: number, g: number, b: number): string {
  return `#${r.toString(16).padStart(2, "0")}${g.toString(16).padStart(2, "0")}${b.toString(16).padStart(2, "0")}`;
}

/** Relative luminance (WCAG 2.x formula) - 0 = black, 1 = white */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Mix a hex color toward white (amount 0→1) */
export function lightenHex(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(
    Math.round(r + (255 - r) * amount),
    Math.round(g + (255 - g) * amount),
    Math.round(b + (255 - b) * amount),
  );
}

/** Mix a hex color toward black (amount 0→1) */
export function darkenHex(hex: string, amount: number): string {
  const [r, g, b] = hexToRgb(hex);
  return rgbToHex(
    Math.round(r * (1 - amount)),
    Math.round(g * (1 - amount)),
    Math.round(b * (1 - amount)),
  );
}

/** WCAG 2.x contrast ratio of two `#rrggbb` colours, 1 (none) to 21. */
export function contrastRatio(a: string, b: string): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** `share` of colour `a` painted over colour `b` (what an alpha of `share` gives). */
export function mixHex(a: string, b: string, share: number): string {
  const [ar, ag, ab] = hexToRgb(a);
  const [br, bg, bb] = hexToRgb(b);
  const mix = (x: number, y: number) => Math.round(x * share + y * (1 - share));
  return rgbToHex(mix(ar, br), mix(ag, bg), mix(ab, bb));
}

/** Smallest contrast ratio text needs (WCAG AA, normal size). */
export const MIN_TEXT_CONTRAST = 4.5;

const TEXT_ON_DARK_FILL = "#ffffff";
const TEXT_ON_LIGHT_FILL = "#111111";

export type BookingThemeMode = "light" | "dark" | "auto";
export type BookingScheme = "light" | "dark";

export function normalizeThemeMode(v: unknown): BookingThemeMode {
  return v === "dark" || v === "auto" ? v : "light";
}

/**
 * Colours of everything that is filled with the primary colour (buttons, the
 * hero, the selected day): the fill, the second stop of its gradient and the
 * text on top. The text is whichever of white and near-black reads better.
 * A few mid-tones (a medium grey, some oranges) take neither with 4.5:1; the
 * fill is then moved a few percent until one of them does.
 */
export function primaryFillColors(primary: string): {
  fill: string;
  container: string;
  on: string;
  /** The fill while the pointer is over a button; the text stays readable on it. */
  hover: string;
} {
  let fill = primary;
  const on =
    contrastRatio(TEXT_ON_DARK_FILL, fill) >= contrastRatio(TEXT_ON_LIGHT_FILL, fill)
      ? TEXT_ON_DARK_FILL
      : TEXT_ON_LIGHT_FILL;
  for (let i = 0; i < 30 && contrastRatio(on, fill) < MIN_TEXT_CONTRAST; i++) {
    fill = on === TEXT_ON_DARK_FILL ? darkenHex(fill, 0.04) : lightenHex(fill, 0.04);
  }
  // The gradient runs towards a lighter tone for dark fills and a darker one
  // for light fills, as before, but only as far as the text stays readable.
  const candidates =
    on === TEXT_ON_DARK_FILL
      ? [lightenHex(fill, 0.25), lightenHex(fill, 0.12), darkenHex(fill, 0.15)]
      : [darkenHex(fill, 0.15), darkenHex(fill, 0.07), lightenHex(fill, 0.2)];
  const container = candidates.find((c) => contrastRatio(on, c) >= MIN_TEXT_CONTRAST) ?? fill;
  // Hover used to fade the whole button to 90 %, which took a mid-tone such
  // as #e63946 from 4.5:1 to 4.2:1. It is a second fill now, on which the
  // text is checked like on the first.
  const hoverCandidates =
    on === TEXT_ON_DARK_FILL
      ? [darkenHex(fill, 0.2), lightenHex(fill, 0.12)]
      : [darkenHex(fill, 0.1), lightenHex(fill, 0.25)];
  const hover =
    hoverCandidates.find((c) => c !== fill && contrastRatio(on, c) >= MIN_TEXT_CONTRAST) ?? fill;
  return { fill, container, on, hover };
}

/** Smallest contrast the shape of a control needs against what surrounds it
 *  (WCAG 1.4.11): a selected day against its neighbours, a button against
 *  the card. */
export const MIN_SHAPE_CONTRAST = 3;

/**
 * Shares of the accent that the button styles paint over the surface:
 * a bookable day, the "soft" button, and what the pointer adds. None exceeds
 * ACCENT_TINT, up to which the accent is readable on its own tint.
 */
export const BUTTON_TINTS = { day: 0.1, soft: 0.15, softHover: 0.2, outlinedHover: 0.1 } as const;

/**
 * What a primary button sits on: the card of the form and of a dialog. (A
 * selected day sits on the calendar panel, but a selection always carries
 * its ring. A seamless embed has no card: there the button sits on the
 * website around it, whose colour nobody here can know.)
 */
function buttonBackground(scheme: BookingScheme): string {
  const v = scheme === "dark" ? DARK_SURFACE_VARS : LIGHT_SURFACE_VARS;
  return v["--color-surface-container-lowest"];
}

/**
 * The line drawn around a filled button. A fill that stands out from the card
 * it sits on needs none ("transparent"). A very light brand colour on the light theme,
 * or a very dark one on the dark theme, would leave a button that cannot be
 * told from the card it sits on (#fff7d6 on white: 1.08:1); it gets a line in
 * the accent, which has 4.5:1 on every surface.
 */
export function primaryEdgeColor(primary: string, scheme: BookingScheme): string {
  const { fill, container } = primaryFillColors(primary);
  // Both ends of the gradient count: a button must not fade into the card
  // at one corner.
  const card = buttonBackground(scheme);
  const standsOut =
    contrastRatio(fill, card) >= MIN_SHAPE_CONTRAST &&
    contrastRatio(container, card) >= MIN_SHAPE_CONTRAST;
  return standsOut ? "transparent" : primaryAccentColor(primary, scheme);
}

/** Surfaces that text in the primary colour sits on, per scheme. */
function accentBackgrounds(scheme: BookingScheme): string[] {
  const v = scheme === "dark" ? DARK_SURFACE_VARS : LIGHT_SURFACE_VARS;
  return [
    v["--color-surface"],
    v["--color-surface-container-lowest"],
    v["--color-surface-container-low"],
    v["--color-surface-container"],
    v["--color-surface-container-high"],
  ];
}

/** Strongest tint of the accent that is used behind accent-coloured text. */
const ACCENT_TINT = 0.2;

/** Lowest contrast of `accent` against every surface and tint it is used on. */
export function accentContrast(accent: string, scheme: BookingScheme): number {
  let lowest = Infinity;
  for (const bg of accentBackgrounds(scheme)) {
    lowest = Math.min(
      lowest,
      contrastRatio(accent, bg),
      contrastRatio(accent, mixHex(accent, bg, ACCENT_TINT)),
    );
  }
  return lowest;
}

/**
 * The primary colour as it is used for text, outlines and tints on the page
 * surfaces: links, the active step, bookable days, "outlined" and "soft"
 * buttons. A dark brand colour is lightened on the dark theme and a light one
 * darkened on the light theme until it has 4.5:1 everywhere it is used.
 * (#0f4c5c on the dark theme used to give 1.8:1 for the bookable days.)
 */
export function primaryAccentColor(primary: string, scheme: BookingScheme): string {
  let accent = primary;
  for (let i = 1; i <= 40 && accentContrast(accent, scheme) < MIN_TEXT_CONTRAST; i++) {
    accent = scheme === "dark" ? lightenHex(primary, i * 0.025) : darkenHex(primary, i * 0.025);
  }
  return accent;
}

/** Lowest alpha from `steps` at which `text` over each of `backgrounds` still has 4.5:1. */
function readableAlpha(text: string, backgrounds: string[], steps: number[]): number {
  for (const alpha of steps) {
    if (backgrounds.every((bg) => contrastRatio(mixHex(text, bg, alpha), bg) >= MIN_TEXT_CONTRAST)) {
      return alpha;
    }
  }
  return 1;
}

function rgba(hex: string, alpha: number): string {
  const [r, g, b] = hexToRgb(hex);
  return alpha >= 1 ? hex : `rgba(${r},${g},${b},${alpha})`;
}

/** Darkening laid over a hero photo. White text keeps 4.5:1 even on a white photo. */
export const HERO_IMAGE_OVERLAY = 0.6;

export interface BookingVars {
  /** The primary colour actually used (falls back to the platzeo green when
   *  the stored value is not a valid `#rrggbb`). */
  primaryColor: string;
  themeMode: BookingThemeMode;
  /** CSS custom properties to set inline on the scope root. */
  inlineVars: Record<string, string>;
  /** Vars written to `.scope { … }` in the stylesheet (auto mode base). */
  baseVars: Record<string, string> | null;
  /** Vars applied inside `prefers-color-scheme: dark` (auto mode only). */
  autoDarkVars: Record<string, string> | null;
}

/** Everything that differs between the light and the dark scheme. */
function schemeVars(primary: string, scheme: BookingScheme): Record<string, string> {
  const accent = primaryAccentColor(primary, scheme);
  return {
    ...(scheme === "dark" ? DARK_SURFACE_VARS : LIGHT_SURFACE_VARS),
    "--color-primary-text": accent,
    "--color-status-confirmed": accent,
    "--color-primary-edge": primaryEdgeColor(primary, scheme),
  };
}

/**
 * Single source for the booking page colour maths. Used by the public page,
 * the embed and the admin preview so the three can never drift.
 *
 * `heroStyle` matters for the hero text: only "sidebyside" puts the text next
 * to the photo instead of on top of it.
 */
export function computeBookingVars({
  primaryColor,
  themeMode,
  hasHeroImage,
  heroStyle,
}: {
  primaryColor: string | null | undefined;
  themeMode: string | null | undefined;
  hasHeroImage: boolean;
  heroStyle?: string | null;
}): BookingVars {
  const primary = isValidHex(primaryColor) ? primaryColor.toLowerCase() : DEFAULT_PRIMARY_COLOR;
  const mode = normalizeThemeMode(themeMode);
  const { fill, container, on, hover } = primaryFillColors(primary);
  const textOnPhoto = hasHeroImage && heroStyle !== "sidebyside";

  // Hero text: on the photo (darkened by HERO_IMAGE_OVERLAY) it is white; on
  // the gradient it is the fill's text colour, and the softer variants only
  // get as transparent as the gradient allows.
  const heroBackgrounds = [fill, container];
  const heroVars: Record<string, string> = textOnPhoto
    ? {
        "--hero-text": "#ffffff",
        "--hero-text-muted": "rgba(255,255,255,0.92)",
        "--hero-text-faint": "rgba(255,255,255,0.85)",
        "--hero-glass-bg": "rgba(255,255,255,0.15)",
      }
    : {
        "--hero-text": on,
        "--hero-text-muted": rgba(on, readableAlpha(on, heroBackgrounds, [0.75, 0.85, 0.92])),
        "--hero-text-faint": rgba(on, readableAlpha(on, heroBackgrounds, [0.6, 0.7, 0.8, 0.9])),
        "--hero-glass-bg": on === TEXT_ON_DARK_FILL ? "rgba(255,255,255,0.15)" : "rgba(0,0,0,0.08)",
      };

  const inlineVars: Record<string, string> = {
    "--color-primary": fill,
    "--color-primary-container": container,
    "--color-primary-hover": hover,
    "--color-on-primary": on,
    ...heroVars,
  };

  // Everything that depends on the scheme (surfaces, the accent) is inline
  // for light and dark. For "auto" it is left out of the inline styles and
  // driven from the stylesheet (base + media query): inline would otherwise
  // always win and defeat the media query.
  if (mode !== "auto") Object.assign(inlineVars, schemeVars(primary, mode));

  return {
    primaryColor: primary,
    themeMode: mode,
    inlineVars,
    baseVars: mode === "auto" ? schemeVars(primary, "light") : null,
    autoDarkVars: mode === "auto" ? schemeVars(primary, "dark") : null,
  };
}

/** What the document behind the booking shell should look like. */
export type BookingDocumentBackground = "surface" | "transparent";

interface BookingStyleInput {
  scope: string; // CSS class name we wrap the booking page in
  fontFamily?: string | null;
  cornerRadius?: number | null;
  buttonStyle?: string | null;
  customCss?: string | null;
  // When set (themeMode "auto"), these CSS vars are applied only inside a
  // `prefers-color-scheme: dark` media query so the page follows the visitor's
  // OS setting. They are NOT applied inline, so light is the default.
  autoDarkVars?: Record<string, string> | null;
  // Base CSS vars written to `.${scope}{}` in the stylesheet (not inline).
  // Used by the "auto" mode so the light defaults don't beat the dark media
  // query the way inline styles would.
  baseVars?: Record<string, string> | null;
  /**
   * Paints `html` and `body` to match the shell, for pages where the shell is
   * the whole document (booking page, embed). "surface" follows the theme, so
   * a dark embed has no light strip below its content; "transparent" lets the
   * host page show through a seamless embed. Leave unset where the shell is
   * part of another page (the admin preview).
   */
  documentBackground?: BookingDocumentBackground | null;
  /** Needed with `documentBackground: "surface"`. */
  themeMode?: BookingThemeMode | null;
}

export function buildScopedBookingCss({
  scope,
  fontFamily,
  cornerRadius,
  buttonStyle,
  customCss,
  autoDarkVars,
  baseVars,
  documentBackground,
  themeMode,
}: BookingStyleInput): string {
  const parts: string[] = [];

  if (documentBackground === "transparent") {
    parts.push(`html, body { background-color: transparent; }`);
  } else if (documentBackground === "surface") {
    const light = LIGHT_SURFACE_VARS["--color-surface"];
    const dark = DARK_SURFACE_VARS["--color-surface"];
    parts.push(`html, body { background-color: ${themeMode === "dark" ? dark : light}; }`);
    if (themeMode === "auto") {
      parts.push(`@media (prefers-color-scheme: dark) { html, body { background-color: ${dark}; } }`);
    }
  }

  if (baseVars && Object.keys(baseVars).length > 0) {
    const decls = Object.entries(baseVars)
      .map(([k, v]) => `${k}: ${v};`)
      .join(" ");
    parts.push(`.${scope} { ${decls} }`);
  }

  // Only a font from the list is written out. This string goes into a
  // <style> element verbatim; a stored value such as `x"}</style><script>…`
  // used to end up in the page as markup.
  if (isBookingFont(fontFamily)) {
    // Inter is the app's own UI font, loaded by the root layout through
    // next/font (variable `--font-inter`). The other four are declared in
    // components/booking/fonts/booking-fonts.css under their own names.
    const family =
      fontFamily === "Inter" ? `var(--font-inter), "Inter"` : JSON.stringify(fontFamily);
    parts.push(
      `.${scope} { font-family: ${family}, system-ui, sans-serif; }`,
      `.${scope} .font-display { font-family: ${family}, system-ui, sans-serif; }`,
    );
  }

  // The focus line of an input is drawn in the primary colour, which may be
  // close to invisible on the page; the accent is not.
  parts.push(`.${scope} .input-underline:focus { border-bottom-color: var(--color-primary-text); }`);

  if (typeof cornerRadius === "number" && Number.isFinite(cornerRadius)) {
    const r = Math.max(0, Math.min(24, cornerRadius));
    // Apply to interactive surfaces (buttons + inputs + cards) but leave
    // plain layout containers alone so the page doesn't look warped.
    parts.push(
      `.${scope} button { border-radius: ${r}px; }`,
      `.${scope} .rounded-md { border-radius: ${r}px; }`,
      `.${scope} .rounded-lg { border-radius: ${r * 1.25}px; }`,
      `.${scope} .rounded-xl { border-radius: ${r * 1.5}px; }`,
    );
  }

  // Button styles restyle what a guest can press: the primary buttons and
  // the selected day, time and party size. They used to match every
  // `.gradient-primary`, and the hero carries that class too: its background
  // went transparent and left white text on the light page. Text and outline
  // use the accent (`--color-primary-text`), which is readable on the page
  // surfaces in both schemes; the fill colour is not.
  //
  // Every style gives an enabled button a shape that has 3:1 against the
  // card: its fill, or a line in the accent where the fill cannot ("soft",
  // "outlined", and a filled button in a colour close to the page). A soft
  // button in a pale brand colour used to be a grey bar that read as
  // disabled. The line is an inset shadow, so no button changes its size.
  const pressable = `.${scope} button.gradient-primary, .${scope} a.gradient-primary`;
  const hovered = `.${scope} button.gradient-primary:hover:not(:disabled), .${scope} a.gradient-primary:hover`;
  const accent = "var(--color-primary-text)";
  const tint = (share: number) => `color-mix(in srgb, ${accent} ${Math.round(share * 100)}%, transparent)`;
  // Hover never fades the button (`hover:opacity-90` cost the label its
  // contrast); it changes the fill to one the label is readable on.
  let hover: string;
  if (buttonStyle === "outlined") {
    parts.push(
      `${pressable} {`,
      `  background: transparent !important;`,
      `  color: ${accent} !important;`,
      `  box-shadow: inset 0 0 0 1px ${accent};`,
      `}`,
    );
    hover = `background: ${tint(BUTTON_TINTS.outlinedHover)} !important`;
  } else if (buttonStyle === "soft") {
    parts.push(
      `${pressable} {`,
      `  background: ${tint(BUTTON_TINTS.soft)} !important;`,
      `  color: ${accent} !important;`,
      `  box-shadow: inset 0 0 0 1px ${accent};`,
      `}`,
    );
    hover = `background: ${tint(BUTTON_TINTS.softHover)} !important`;
  } else {
    parts.push(`${pressable} { box-shadow: inset 0 0 0 1px var(--color-primary-edge, transparent); }`);
    // As an image, like the gradient it replaces. A background colour would
    // fade in from transparent (the buttons animate their colours) while
    // the gradient is gone at once: the button flashed white under the
    // pointer.
    hover = "background-image: linear-gradient(var(--color-primary-hover), var(--color-primary-hover))";
  }
  // The same line for what is always filled, whatever the button style: the
  // circle of the current step, the tick of the done screen and the buttons
  // of the event and activity dialogs.
  parts.push(`.${scope} .primary-edge { box-shadow: inset 0 0 0 1px var(--color-primary-edge, transparent); }`);
  // Only where a pointer can hover: on a touch screen the hover of the last
  // tap would stick to the day or time the guest has just chosen.
  parts.push(`@media (hover: hover) { ${hovered} { ${hover}; opacity: 1; } }`);

  // What the guest has chosen (day, time, party size, and the slot and
  // duration in the activity dialog) is told apart by more than a colour: a
  // ring in the accent and bolder digits, in every button style. The ring
  // has 4.5:1 against the neighbours and the surface whatever the brand
  // colour is. With "soft" the selected day used to differ from the other
  // days by 1.1:1 and nothing else. After the button rules on purpose: same
  // specificity, so the ring replaces the thinner line of a button.
  parts.push(
    `.${scope} button[aria-pressed="true"] {`,
    `  box-shadow: inset 0 0 0 var(--selected-ring, 2px) ${accent};`,
    `  font-weight: 600;`,
    `}`,
  );

  if (autoDarkVars && Object.keys(autoDarkVars).length > 0) {
    const decls = Object.entries(autoDarkVars)
      .map(([k, v]) => `${k}: ${v};`)
      .join(" ");
    parts.push(
      `@media (prefers-color-scheme: dark) { .${scope} { ${decls} } }`,
    );
  }

  // Restaurant-supplied CSS — validated on save, but re-checked here so a
  // value written before the check existed (or via another path) can never
  // break out of the <style> element or the scoping wrapper.
  const safeCustomCss = sanitizeCustomCss(customCss);
  if (safeCustomCss) {
    parts.push(`.${scope} { ${safeCustomCss} }`);
  }

  return parts.join("\n");
}
