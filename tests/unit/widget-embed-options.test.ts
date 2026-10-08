import { describe, expect, it } from "vitest";
import { EMBED_ID_MAX, parseEmbedOptions, resolveEmbedTheme, usablePrimary } from "@/app/[slug]/embed/options";

// The query parameters of /embed (findings MA-W1, MA-W11 and MA-W20).

describe("embed address: options", () => {
  it("has the restaurant's own settings and the table form only by default", () => {
    expect(parseEmbedOptions({})).toEqual({
      widgetId: "default",
      theme: null,
      primary: null,
      lang: null,
      compact: false,
      seamless: false,
      activities: false,
      events: false,
    });
  });

  it("reads every parameter", () => {
    expect(
      parseEmbedOptions({
        id: "reservierung",
        theme: "dark",
        primary: "14422b",
        lang: "en",
        compact: "1",
        seamless: "true",
        sections: "activities,events",
      }),
    ).toEqual({
      widgetId: "reservierung",
      theme: "dark",
      primary: "#14422b",
      lang: "en",
      compact: true,
      seamless: true,
      activities: true,
      events: true,
    });
  });

  // MA-W20: `lang=EN` and `theme=DARK` were ignored.
  it("takes values in any case", () => {
    const opts = parseEmbedOptions({ theme: "DARK", lang: " EN ", compact: "TRUE", seamless: "Yes", sections: "ALL" });
    expect(opts).toMatchObject({ theme: "dark", lang: "en", compact: true, seamless: true, activities: true, events: true });
  });

  it("ignores values it does not know", () => {
    const opts = parseEmbedOptions({ theme: "sepia", lang: "fr", primary: "#1a4", compact: "0", seamless: "", sections: "menu" });
    expect(opts).toMatchObject({ theme: null, lang: null, primary: null, compact: false, seamless: false, activities: false, events: false });
  });

  // MA-W11: the same trimming and the same length as public/widget.js.
  it("trims the id and cuts it at 64 characters", () => {
    expect(parseEmbedOptions({ id: "  reservierung " }).widgetId).toBe("reservierung");
    expect(parseEmbedOptions({ id: "a".repeat(65) }).widgetId).toBe("a".repeat(EMBED_ID_MAX));
    expect(parseEmbedOptions({ id: "   " }).widgetId).toBe("default");
    expect(parseEmbedOptions({ id: ["first", "second"] }).widgetId).toBe("first");
  });
});

// MA-W1: near-white text on a light website for every visitor whose device
// is in dark mode.
describe("embed address: theme of a seamless embed", () => {
  const seamless = (theme: "light" | "dark" | "auto" | null) => ({ seamless: true, theme });

  it("never follows the device", () => {
    expect(resolveEmbedTheme(seamless("auto"), "light")).toBe("light");
    expect(resolveEmbedTheme(seamless("auto"), "dark")).toBe("light");
    expect(resolveEmbedTheme(seamless(null), "auto")).toBe("light");
  });

  it("is dark when the address asks for it", () => {
    expect(resolveEmbedTheme(seamless("dark"), "light")).toBe("dark");
    expect(resolveEmbedTheme(seamless("light"), "dark")).toBe("light");
  });

  it("keeps a restaurant's own light or dark theme", () => {
    expect(resolveEmbedTheme(seamless(null), "dark")).toBeNull();
    expect(resolveEmbedTheme(seamless(null), "light")).toBeNull();
    expect(resolveEmbedTheme(seamless(null), null)).toBeNull();
  });

  it("leaves an embed with its own background as it was", () => {
    for (const theme of ["light", "dark", "auto", null] as const) {
      expect(resolveEmbedTheme({ seamless: false, theme }, "auto")).toBe(theme);
    }
  });
});

// MA-W22 / G-29: `primary=ffffff` gave white buttons on a white card.
describe("embed address: a primary colour that vanishes", () => {
  it("is ignored on the theme it vanishes in", () => {
    expect(usablePrimary("#ffffff", "light")).toBeNull();
    expect(usablePrimary("#f7f9fb", "light")).toBeNull();
    expect(usablePrimary("#000000", "dark")).toBeNull();
    expect(usablePrimary("#ffffff", "auto")).toBeNull();
    expect(usablePrimary("#101214", "auto")).toBeNull();
  });

  it("is kept where it can be seen", () => {
    expect(usablePrimary("#ffffff", "dark")).toBe("#ffffff");
    expect(usablePrimary("#000000", "light")).toBe("#000000");
    for (const colour of ["#14422b", "#b8452f", "#ffd400", "#ff9900", "#2f6fed"]) {
      expect(usablePrimary(colour, "light"), colour).toBe(colour);
    }
    for (const colour of ["#14422b", "#b8452f", "#ffd400", "#2f6fed"]) {
      expect(usablePrimary(colour, "auto"), colour).toBe(colour);
    }
  });

  it("has nothing to say without a colour", () => {
    expect(usablePrimary(null, "light")).toBeNull();
  });
});
