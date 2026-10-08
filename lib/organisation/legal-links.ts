/**
 * Which of the two legal links of the booking page are missing, as the words
 * the first-steps guide puts into its sentence, or null when both are
 * entered. Pure, and apart from setup.ts because the guide is a client
 * component and setup.ts reads the database.
 */
export function missingLegalLinks(state: { hasImprintLink: boolean; hasPrivacyLink: boolean }): string | null {
  if (!state.hasImprintLink && !state.hasPrivacyLink) return "die Links zu Ihrem Impressum und Ihrer Datenschutzerklärung";
  if (!state.hasImprintLink) return "der Link zu Ihrem Impressum";
  if (!state.hasPrivacyLink) return "der Link zu Ihrer Datenschutzerklärung";
  return null;
}
