import { afterEach, describe, expect, it, vi } from "vitest";
import { walletLogoUrl } from "@/lib/loyalty/google-pass";

describe("the logo of a Google Wallet class", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("falls back to the Platzeo icon when the restaurant has no logo", () => {
    vi.stubEnv("AUTH_URL", "https://www.platzeo.de");
    expect(walletLogoUrl(null)).toBe("https://www.platzeo.de/icon-512.png");
    expect(walletLogoUrl("  ")).toBe("https://www.platzeo.de/icon-512.png");
  });

  it("puts the site's address in front of an uploaded logo", () => {
    vi.stubEnv("AUTH_URL", "https://www.platzeo.de/");
    expect(walletLogoUrl("/uploads/abc/logo.png")).toBe("https://www.platzeo.de/uploads/abc/logo.png");
  });

  it("keeps a full https address to a PNG or JPEG", () => {
    expect(walletLogoUrl("https://cdn.example.org/a/logo.JPG")).toBe("https://cdn.example.org/a/logo.JPG");
  });

  it("uses the icon for formats Google may not take and for plain http", () => {
    vi.stubEnv("AUTH_URL", "https://www.platzeo.de");
    expect(walletLogoUrl("/uploads/abc/logo.webp")).toBe("https://www.platzeo.de/icon-512.png");
    expect(walletLogoUrl("/uploads/abc/logo.svg")).toBe("https://www.platzeo.de/icon-512.png");
    expect(walletLogoUrl("http://example.org/logo.png")).toBe("https://www.platzeo.de/icon-512.png");
  });
});
