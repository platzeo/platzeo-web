// Builds the scoped CSS string + Google-font href for the public booking
// page based on the restaurant's design settings (font, corner radius,
// button style, custom CSS). Used by both /[slug]/page.tsx and the embed.

const FONT_HREFS: Record<string, string> = {
  "Inter": "https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap",
  "DM Sans": "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&display=swap",
  "Playfair Display": "https://fonts.googleapis.com/css2?family=Playfair+Display:wght@400;500;600;700&display=swap",
  "Lora": "https://fonts.googleapis.com/css2?family=Lora:wght@400;500;600;700&display=swap",
  "Space Grotesk": "https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&display=swap",
};

/** The fonts the design settings offer. Nothing else is ever written to a page. */
export const BOOKING_FONTS = Object.keys(FONT_HREFS) as readonly string[];

export function isBookingFont(value: unknown): value is string {
  return typeof value === "string" && Object.hasOwn(FONT_HREFS, value);
}

export function getFontHref(fontFamily: string | null | undefined): string | null {
  if (!isBookingFont(fontFamily)) return null;
  return FONT_HREFS[fontFamily];
}

export const CUSTOM_CSS_MAX_LENGTH = 20_000;

// Constructs that must never appear in restaurant-supplied CSS. The CSS is
// injected via <style dangerouslySetInnerHTML>, so anything that could close
// the style element, pull in remote stylesheets or (in legacy engines) run
// script is rejected outright. Backslashes are banned too so none of these
// tokens can be smuggled in via CSS escape sequences (e.g. `\3c` for `<`).
const BANNED_CSS_PATTERNS: RegExp[] = [
  /[<>]/,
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
 * Validate restaurant-supplied custom CSS for the public booking page.
 * Returns the input unchanged when it is acceptable, otherwise "" — the
 * caller must treat an empty result as "no custom CSS". Rejects:
 *   - `<` / `>` (and therefore `</style>`), backslash escapes
 *   - `@import`, `expression(`, `javascript:` and similar legacy vectors
 *   - `url(...)` with a scheme other than http(s) or `data:image/…`
 *   - unbalanced braces or a `}` that would escape the scoping wrapper
 */
export function sanitizeCustomCss(css: string | null | undefined): string {
  if (typeof css !== "string") return "";
  if (!css.trim()) return "";
  if (css.length > CUSTOM_CSS_MAX_LENGTH) return "";

  // Check against a comment-stripped copy so `@im/**/port`-style splitting
  // cannot hide a banned token; the original text is what gets returned.
  // Comments are found the way a browser finds them: a `/*` inside a string
  // is text, not a comment. A regex strip got that wrong and let
  // `content: "/*"; } body { … } .x { content: "*/"` hide the closing brace.
  const scanned = scanCss(css);
  if (!scanned) return "";
  const { stripped, structure } = scanned;

  for (const re of BANNED_CSS_PATTERNS) {
    if (re.test(stripped)) return "";
  }

  for (const match of stripped.matchAll(CSS_URL_RE)) {
    // Browsers drop tabs and line breaks inside a URL, so `java<tab>script:`
    // is a scheme too.
    const target = match[2].replace(/[\t\n\r\f]/g, "").trim();
    if (!URL_SCHEME_RE.test(target)) continue; // relative / same-origin path
    if (/^https?:\/\//i.test(target)) continue;
    if (/^data:image\//i.test(target)) continue;
    return "";
  }

  // Braces must balance and the depth may never drop below zero, otherwise a
  // stray `}` would close the `.scope { … }` wrapper and let rules leak out.
  // Counted without string contents: a brace inside a string is harmless.
  let depth = 0;
  for (const ch of structure) {
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth < 0) return "";
    }
  }
  if (depth !== 0) return "";

  return css;
}

/**
 * Splits CSS into comments, strings and the rest. Returns the text without
 * comments (`stripped`) and the text without comments and string contents
 * (`structure`), or null when a string or comment is not closed.
 */
function scanCss(css: string): { stripped: string; structure: string } | null {
  let stripped = "";
  let structure = "";
  let i = 0;
  while (i < css.length) {
    const ch = css[i];
    if (ch === "/" && css[i + 1] === "*") {
      const end = css.indexOf("*/", i + 2);
      if (end === -1) return null;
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
      stripped += css.slice(i, j + 1);
      structure += ch + ch;
      i = j + 1;
      continue;
    }
    stripped += ch;
    structure += ch;
    i++;
  }
  return { stripped, structure };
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

export type BookingThemeMode = "light" | "dark" | "auto";

export function normalizeThemeMode(v: unknown): BookingThemeMode {
  return v === "dark" || v === "auto" ? v : "light";
}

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

/**
 * Single source for the booking page colour maths. Used by the public page,
 * the embed and the admin preview so the three can never drift.
 */
export function computeBookingVars({
  primaryColor,
  themeMode,
  hasHeroImage,
}: {
  primaryColor: string | null | undefined;
  themeMode: string | null | undefined;
  hasHeroImage: boolean;
}): BookingVars {
  const primary = isValidHex(primaryColor) ? primaryColor : DEFAULT_PRIMARY_COLOR;
  const mode = normalizeThemeMode(themeMode);

  // Light primaries need dark text on top; dark primaries need white text.
  const isLightPrimary = luminance(primary) > 0.4;
  const containerColor = isLightPrimary
    ? darkenHex(primary, 0.15)
    : lightenHex(primary, 0.25);
  const onPrimary = isLightPrimary ? "#1a1a1a" : "#ffffff";

  const heroTextMain = isLightPrimary ? "#1a1a1a" : "#ffffff";
  const heroTextMuted = isLightPrimary ? "rgba(26,26,26,0.7)" : "rgba(255,255,255,0.75)";
  const heroTextFaint = isLightPrimary ? "rgba(26,26,26,0.5)" : "rgba(255,255,255,0.6)";
  const heroGlassBg = isLightPrimary ? "rgba(0,0,0,0.08)" : "rgba(255,255,255,0.15)";

  const inlineVars: Record<string, string> = {
    "--color-primary": primary,
    "--color-primary-container": containerColor,
    "--color-primary-hover": darkenHex(primary, 0.2),
    "--color-on-primary": onPrimary,
    "--color-status-confirmed": primary,
    "--hero-text": hasHeroImage ? "#ffffff" : heroTextMain,
    "--hero-text-muted": hasHeroImage ? "rgba(255,255,255,0.75)" : heroTextMuted,
    "--hero-text-faint": hasHeroImage ? "rgba(255,255,255,0.6)" : heroTextFaint,
    "--hero-glass-bg": hasHeroImage ? "rgba(255,255,255,0.15)" : heroGlassBg,
  };

  // Surfaces: explicit inline for light/dark. For "auto" they are left out of
  // the inline styles and driven from the stylesheet (base + media query) —
  // inline would otherwise always win and defeat the media query.
  if (mode === "dark") Object.assign(inlineVars, DARK_SURFACE_VARS);
  else if (mode === "light") Object.assign(inlineVars, LIGHT_SURFACE_VARS);

  return {
    primaryColor: primary,
    themeMode: mode,
    inlineVars,
    baseVars: mode === "auto" ? LIGHT_SURFACE_VARS : null,
    autoDarkVars: mode === "auto" ? DARK_SURFACE_VARS : null,
  };
}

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
  // Used by the admin preview's "auto" mode so the light defaults don't beat
  // the dark media query the way inline styles would.
  baseVars?: Record<string, string> | null;
}

export function buildScopedBookingCss({
  scope,
  fontFamily,
  cornerRadius,
  buttonStyle,
  customCss,
  autoDarkVars,
  baseVars,
}: BookingStyleInput): string {
  const parts: string[] = [];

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
    const safeFamily = JSON.stringify(fontFamily);
    parts.push(
      `.${scope} { font-family: ${safeFamily}, system-ui, sans-serif; }`,
      `.${scope} .font-display { font-family: ${safeFamily}, system-ui, sans-serif; }`,
    );
  }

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

  // Button-style overrides target the .gradient-primary class used by the
  // primary <Button variant="primary"> CTAs.
  if (buttonStyle === "outlined") {
    parts.push(
      `.${scope} .gradient-primary {`,
      `  background: transparent !important;`,
      `  color: var(--color-primary) !important;`,
      `  border: 1px solid var(--color-primary) !important;`,
      `}`,
    );
  } else if (buttonStyle === "soft") {
    parts.push(
      `.${scope} .gradient-primary {`,
      `  background: color-mix(in srgb, var(--color-primary) 15%, transparent) !important;`,
      `  color: var(--color-primary) !important;`,
      `}`,
    );
  }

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
