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

export function getFontHref(fontFamily: string | null | undefined): string | null {
  if (!fontFamily) return null;
  return FONT_HREFS[fontFamily] ?? null;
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
  const stripped = css.replace(/\/\*[\s\S]*?\*\//g, "");

  for (const re of BANNED_CSS_PATTERNS) {
    if (re.test(stripped)) return "";
  }

  for (const match of stripped.matchAll(CSS_URL_RE)) {
    const target = match[2].trim();
    if (!URL_SCHEME_RE.test(target)) continue; // relative / same-origin path
    if (/^https?:\/\//i.test(target)) continue;
    if (/^data:image\//i.test(target)) continue;
    return "";
  }

  // Braces must balance and the depth may never drop below zero, otherwise a
  // stray `}` would close the `.scope { … }` wrapper and let rules leak out.
  let depth = 0;
  for (const ch of stripped) {
    if (ch === "{") depth++;
    else if (ch === "}") {
      depth--;
      if (depth < 0) return "";
    }
  }
  if (depth !== 0) return "";

  return css;
}

// Light-mode surface vars. The public page/embed rely on globals.css defaults
// for light, but the admin preview needs them explicitly to neutralise the
// admin's own theme inside the preview scope (and to back the "auto" base).
export const LIGHT_SURFACE_VARS: Record<string, string> = {
  "--color-surface": "#ffffff",
  "--color-surface-dim": "#f5f7f8",
  "--color-surface-bright": "#ffffff",
  "--color-surface-container-lowest": "#ffffff",
  "--color-surface-container-low": "#f5f7f8",
  "--color-surface-container": "#eef1f2",
  "--color-surface-container-high": "#e7eaeb",
  "--color-surface-container-highest": "#e1e4e5",
  "--color-on-surface": "#1a1a1a",
  "--color-on-surface-variant": "rgba(26,26,26,0.7)",
  "--color-outline": "#73797d",
  "--color-outline-variant": "#c2c7cb",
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

  if (fontFamily) {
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
