import { describe, expect, it } from "vitest";
import { EMBED_ID_MAX, parseEmbedOptions, resolveEmbedLook, usablePrimary } from "@/app/[slug]/embed/options";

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
      selection: null,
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
        date: "2026-10-27",
        time: "19:30",
        partySize: "4",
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
      selection: { date: "2026-10-27", time: "19:30", partySize: 4 },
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

  // WP-S5 / S2CF-03: a free time on the website opens the form with it chosen.
  it("takes a slot only with a real date and leaves out a time or party size that cannot be one", () => {
    expect(parseEmbedOptions({ date: "2026-10-27" }).selection).toEqual({ date: "2026-10-27", time: null, partySize: null });
    expect(parseEmbedOptions({ date: "2026-02-30", time: "19:30", partySize: "2" }).selection).toBeNull();
    expect(parseEmbedOptions({ date: "27.10.2026", time: "19:30" }).selection).toBeNull();
    expect(parseEmbedOptions({ time: "19:30", partySize: "2" }).selection).toBeNull();
    expect(parseEmbedOptions({ date: "2026-10-27", time: "24:00", partySize: "0" }).selection).toEqual({ date: "2026-10-27", time: null, partySize: null });
    expect(parseEmbedOptions({ date: "2026-10-27", time: "7:30", partySize: "2.5" }).selection).toEqual({ date: "2026-10-27", time: null, partySize: null });
    expect(parseEmbedOptions({ date: ["2026-10-27", "2026-10-28"], time: "00:30", partySize: "12" }).selection).toEqual({ date: "2026-10-27", time: "00:30", partySize: 12 });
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
// is in dark mode, and for every visitor of a seamless frame that took a
// restaurant's dark theme without being asked.
describe("embed address: look of a seamless embed", () => {
  const seamless = (theme: "light" | "dark" | "auto" | null) => ({ seamless: true, theme });

  it("never follows the device", () => {
    expect(resolveEmbedLook(seamless("auto"), "light")).toEqual({ theme: "light", seamless: true, guess: "light" });
    expect(resolveEmbedLook(seamless("auto"), "dark")).toEqual({ theme: "light", seamless: true, guess: "light" });
    expect(resolveEmbedLook(seamless(null), "auto")).toEqual({ theme: "light", seamless: true, guess: "light" });
  });

  it("is see-through in the theme the address asks for, and guesses nothing", () => {
    expect(resolveEmbedLook(seamless("dark"), "light")).toEqual({ theme: "dark", seamless: true, guess: null });
    expect(resolveEmbedLook(seamless("light"), "dark")).toEqual({ theme: "light", seamless: true, guess: null });
    expect(resolveEmbedLook(seamless("dark"), "dark")).toEqual({ theme: "dark", seamless: true, guess: null });
  });

  it("keeps a light restaurant light and see-through", () => {
    expect(resolveEmbedLook(seamless(null), "light")).toEqual({ theme: null, seamless: true, guess: "light" });
    expect(resolveEmbedLook(seamless(null), null)).toEqual({ theme: null, seamless: true, guess: "light" });
  });

  // Light text of the dark theme on a page nobody has looked at.
  it("gives a dark restaurant its own background when the address names no theme", () => {
    expect(resolveEmbedLook(seamless(null), "dark")).toEqual({ theme: null, seamless: false, guess: "own" });
  });

  it("leaves an embed with its own background as it was", () => {
    for (const theme of ["light", "dark", "auto", null] as const) {
      expect(resolveEmbedLook({ seamless: false, theme }, "auto")).toEqual({ theme, seamless: false, guess: null });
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
