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

  if (typeof customCss === "string" && customCss.trim()) {
    // Restaurant-supplied CSS — scoped so it can't escape the booking page.
    // CSS itself can't run code, but we still wrap to limit blast radius.
    parts.push(`.${scope} { ${customCss} }`);
  }

  return parts.join("\n");
}
