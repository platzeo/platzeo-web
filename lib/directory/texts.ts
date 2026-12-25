/** The words of the directory's pages. */
import type { Town } from "@/lib/directory/towns";
import type { GuestLang } from "@/lib/guest-language";

const DE = {
  findTable: "Tisch finden",
  restaurantsIn: (town: string) => `Restaurants in ${town}`,
  metaDescription: "Freie Tische sehen und direkt beim Restaurant reservieren.",
  metaTown: (town: string) => `Freie Tische in ${town} sehen und direkt beim Restaurant reservieren.`,
  metaRestaurant: (name: string, town: string) => `${name} in ${town}: Öffnungszeiten, Adresse und freie Tische.`,
  what: "Ort, Name oder Küche",
  whatExample: "Hildesheim",
  date: "Tag",
  time: "Uhrzeit",
  guests: "Personen",
  search: "Suchen",
  showTimes: "Zeiten anzeigen",
  nothingFound: "Dazu gibt es hier kein Restaurant.",
  nobodyYet: "Hier stehen noch keine Restaurants.",
  allRestaurants: "Alle Restaurants",
  towns: "Orte",
  previous: "Zurück",
  next: "Weiter",
  pages: "Seiten",
  timesFor: (name: string) => `Freie Zeiten, ${name}`,
  noTimes: "An diesem Tag ist nichts frei.",
  nextTimes: (day: string) => `An diesem Tag ist nichts frei, wieder am ${day}:`,
  onRequest: "Auf Anfrage",
  timesFailed: "Die freien Zeiten lassen sich gerade nicht laden.",
  oclock: (time: string) => `${time} Uhr`,
  freeTables: "Freie Tische",
  book: "Tisch reservieren",
  today: "Heute",
  tomorrow: "Morgen",
  hours: "Öffnungszeiten",
  closed: "geschlossen",
  addressHeading: "Adresse",
  map: "Karte öffnen",
  menu: "Speisekarte",
  goneTitle: "Dieses Restaurant steht nicht mehr im Verzeichnis.",
  pictureOf: (name: string, n: number) => `${name}, Bild ${n}`,
};

export type DirectoryTexts = typeof DE;

const EN: DirectoryTexts = {
  findTable: "Find a table",
  restaurantsIn: (town) => `Restaurants in ${town}`,
  metaDescription: "See available tables and book directly with the restaurant.",
  metaTown: (town) => `See available tables in ${town} and book directly with the restaurant.`,
  metaRestaurant: (name, town) => `${name} in ${town}: opening hours, address and available tables.`,
  what: "Town, name or cuisine",
  whatExample: "Hildesheim",
  date: "Date",
  time: "Time",
  guests: "Guests",
  search: "Search",
  showTimes: "Show times",
  nothingFound: "No restaurant here matches that.",
  nobodyYet: "No restaurants here yet.",
  allRestaurants: "All restaurants",
  towns: "Towns",
  previous: "Back",
  next: "Next",
  pages: "Pages",
  timesFor: (name) => `Available times at ${name}`,
  noTimes: "No tables are available on this day.",
  nextTimes: (day) => `No tables are available on this day. Next on ${day}:`,
  onRequest: "On request",
  timesFailed: "The available times cannot be loaded right now.",
  oclock: (time) => time,
  freeTables: "Available tables",
  book: "Book a table",
  today: "Today",
  tomorrow: "Tomorrow",
  hours: "Opening hours",
  closed: "closed",
  addressHeading: "Address",
  map: "Open map",
  menu: "Menu",
  goneTitle: "This restaurant is no longer in the directory.",
  pictureOf: (name, n) => `${name}, picture ${n}`,
};

export const directoryTexts = (lang: GuestLang): DirectoryTexts => (lang === "en" ? EN : DE);

/** "Hildesheim", or "Neustadt, Niedersachsen" and "Neustadt, PLZ 3…" where there are two. */
export function townTitle(town: Town, lang: GuestLang): string {
  if (town.state) return `${town.name}, ${town.state}`;
  if (town.postcodeDigit) return `${town.name}, ${lang === "en" ? "postcode" : "PLZ"} ${town.postcodeDigit}…`;
  return town.name;
}

function written(date: string, lang: GuestLang, options: Intl.DateTimeFormatOptions): string {
  const [y, m, d] = date.split("-").map(Number);
  return new Intl.DateTimeFormat(lang === "en" ? "en-GB" : "de-DE", { ...options, timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/** "Freitag, 25. Dezember" / "Friday, 25 December" for YYYY-MM-DD. */
export const dayName = (date: string, lang: GuestLang) =>
  written(date, lang, { weekday: "long", day: "numeric", month: "long" });

/** "Freitag" / "Friday". */
export const weekday = (date: string, lang: GuestLang) => written(date, lang, { weekday: "long" });
