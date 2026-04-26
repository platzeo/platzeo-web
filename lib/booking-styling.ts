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

interface BookingStyleInput {
  scope: string; // CSS class name we wrap the booking page in
  fontFamily?: string | null;
  cornerRadius?: number | null;
  buttonStyle?: string | null;
  customCss?: string | null;
}

export function buildScopedBookingCss({
  scope,
  fontFamily,
  cornerRadius,
  buttonStyle,
  customCss,
}: BookingStyleInput): string {
  const parts: string[] = [];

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

  if (typeof customCss === "string" && customCss.trim()) {
    // Restaurant-supplied CSS — scoped so it can't escape the booking page.
    // CSS itself can't run code, but we still wrap to limit blast radius.
    parts.push(`.${scope} { ${customCss} }`);
  }

  return parts.join("\n");
}
