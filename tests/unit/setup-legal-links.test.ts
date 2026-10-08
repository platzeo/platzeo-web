import { describe, expect, it } from "vitest";
import { missingLegalLinks } from "@/lib/organisation/legal-links";
import { goLiveProblem, guideSteps } from "@/lib/organisation/setup";

// S2GP-1: the first-steps guide asks for the Impressum and Datenschutz links
// of the booking page, and a missing link never keeps a restaurant offline.
describe("legal links in the first-steps guide", () => {
  it("names what is missing", () => {
    expect(missingLegalLinks({ hasImprintLink: false, hasPrivacyLink: false })).toBe(
      "die Links zu Ihrem Impressum und Ihrer Datenschutzerklärung",
    );
    expect(missingLegalLinks({ hasImprintLink: false, hasPrivacyLink: true })).toBe("der Link zu Ihrem Impressum");
    expect(missingLegalLinks({ hasImprintLink: true, hasPrivacyLink: false })).toBe(
      "der Link zu Ihrer Datenschutzerklärung",
    );
    expect(missingLegalLinks({ hasImprintLink: true, hasPrivacyLink: true })).toBeNull();
  });

  it("is not a step and not a condition for going live", () => {
    const state = { status: "setup", hasHours: true, hasTables: true, bookingPageActive: false };
    expect(guideSteps(state)?.map((s) => s.id)).toEqual(["hours", "tables", "bookingPage"]);
    expect(goLiveProblem(state)).toBeNull();
  });
});
