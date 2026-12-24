import { describe, expect, it } from "vitest";
import { zonedDateTime } from "@/lib/dates";
import { directoryEntry } from "@/lib/directory/entry";
import { defaultMoment, readSearch } from "@/lib/directory/search";
import { restaurantJsonLd } from "@/lib/directory/structured-data";
import { nearestTimes } from "@/lib/directory/times";
import { townTitle } from "@/lib/directory/texts";
import { postalAddress, townOf, withOwnTowns } from "@/lib/directory/towns";

const ID = "11111111-1111-4111-8111-111111111111";
const row = {
  id: ID,
  slug: "zur-linde",
  name: "Zur Linde",
  description: null,
  address: "Marktstraße 14, 31134 Hildesheim",
  city: "Hildesheim",
  country: "DE",
  federalState: null,
  phone: "05121 1234",
  heroImageUrl: null,
  cuisines: ["german", "nobody-knows-this"],
  directoryText: "Braten </script> und Bier.",
  directoryImages: [`/uploads/${ID}/directory/a.webp`, "/uploads/another-restaurant/directory/b.webp"],
  menuUrl: null,
  confirmationMode: "instant" as const,
  requestModeAbovePartySize: null,
};

describe("the town of a restaurant", () => {
  it.each([
    [{ address: "Marktstraße 14", city: "Hildesheim" }, "Marktstraße 14", null, "hildesheim"],
    [{ address: "Marktstraße 14, 31134 Hildesheim", city: "Hildesheim" }, "Marktstraße 14", "31134", "hildesheim"],
    [{ address: "Marktstraße 14, Hildesheim", city: "31134 Hildesheim" }, "Marktstraße 14", "31134", "hildesheim"],
    [{ address: "Rosenheimer Str. 5, 81667 München", city: "" }, "Rosenheimer Str. 5", "81667", "muenchen"],
    [{ address: "Zeil 1", city: "Frankfurt am Main" }, "Zeil 1", null, "frankfurt-am-main"],
  ])("%j", (place, street, postcode, slug) => {
    expect(postalAddress(place)).toMatchObject({ street, postcode });
    expect(townOf(place)?.slug).toBe(slug);
  });
});

it("keeps two towns of the same name apart, by state or by postal code", () => {
  const at = (address: string, city: string, federalState: string | null = null) => directoryEntry({ ...row, address, city, federalState });
  const towns = (...entries: ReturnType<typeof at>[]) => withOwnTowns(entries).map(({ town }) => [town.slug, townTitle(town, "de")]);
  const north = at("Marktstraße 1, 31535 Neustadt", "Neustadt");
  const west = at("Hauptstraße 1, 67433 Neustadt", "Neustadt");

  expect(towns(north, west, at("Osterstraße 1, 31134 Hildesheim", "Hildesheim"))).toEqual([
    ["neustadt-3", "Neustadt, Niedersachsen"],
    ["neustadt-6", "Neustadt, Rheinland-Pfalz"],
    ["hildesheim", "Hildesheim"],
  ]);
  // Two states among the 3s: the state does not name them.
  expect(towns(north, at("Am Markt 1, 35279 Neustadt", "Neustadt", "HE"), west)[0]).toEqual(["neustadt-3", "Neustadt, PLZ 3…"]);
  expect(towns(north, north)[0]).toEqual(["neustadt", "Neustadt"]);
});

describe("what a guest looks for", () => {
  const at = (time: string) => zonedDateTime("2026-06-10", time);
  it.each([
    ["12:00", "2026-06-10", "19:00"],
    ["19:00", "2026-06-10", "19:30"],
    ["21:59", "2026-06-10", "22:00"],
    ["22:00", "2026-06-11", "19:00"],
  ])("opens at %s with %s, %s", (now, date, time) => {
    expect(defaultMoment(at(now))).toEqual({ date, time });
  });

  it("answers an address that makes no sense with tonight for two", () => {
    const search = readSearch({ datum: "2020-02-30", zeit: "25:99", personen: "-3", seite: "x", lang: "fr" }, at("12:00"));
    expect(search).toEqual({ query: "", date: "2026-06-10", time: "19:00", partySize: 2, page: 1, lang: "de" });
  });

  it("shows the times around the wanted one", () => {
    expect(nearestTimes(["12:00", "17:30", "18:30", "19:00", "20:00", "22:00"], "19:00")).toEqual(["17:30", "18:30", "19:00", "20:00"]);
  });
});

describe("structured data", () => {
  const opening = {
    shifts: [{ dayOfWeek: 4, startTime: "18:00:00", endTime: "25:30:00", isActive: true }],
    // Closed on Friday the 12th.
    specialDays: [{ id: "1", startDate: "2026-06-12", endDate: "2026-06-12", hours: null }],
    state: null,
  };
  const build = (entry = directoryEntry(row)) =>
    restaurantJsonLd({ entry, origin: "https://zur-linde.platzeo.de", opening, today: "2026-06-10", lang: "de" });

  // Google, "Local business": name and address are required, the opening
  // hours need opens, closes and the day, a date of its own needs both ends.
  // https://developers.google.com/search/docs/appearance/structured-data/local-business
  it("has the fields Google asks for", () => {
    const data = build()!;
    expect(data).toMatchObject({
      "@context": "https://schema.org",
      "@type": "Restaurant",
      name: "Zur Linde",
      address: {
        "@type": "PostalAddress",
        streetAddress: "Marktstraße 14",
        postalCode: "31134",
        addressLocality: "Hildesheim",
        addressCountry: "DE",
      },
      url: "https://zur-linde.platzeo.de/",
      servesCuisine: ["Deutsch"],
      // Never another restaurant's upload.
      image: [`https://zur-linde.platzeo.de/uploads/${ID}/directory/a.webp`],
      openingHoursSpecification: [{ "@type": "OpeningHoursSpecification", dayOfWeek: "Friday", opens: "18:00", closes: "01:30" }],
      specialOpeningHoursSpecification: [
        { "@type": "OpeningHoursSpecification", validFrom: "2026-06-12", validThrough: "2026-06-12", opens: "00:00", closes: "00:00" },
      ],
      acceptsReservations: true,
      potentialAction: {
        "@type": "ReserveAction",
        target: { "@type": "EntryPoint", urlTemplate: "https://zur-linde.platzeo.de/" },
        result: { "@type": "FoodEstablishmentReservation" },
      },
    });
  });

  it("says nothing without an address", () => {
    expect(build(directoryEntry({ ...row, address: "", city: "Hildesheim" }))).toBeNull();
  });
});
