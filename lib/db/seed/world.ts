import { hashToken } from "../../security";
import { encryptSecret, twoFactorKey } from "../../two-factor/key";
import { fromBase32 } from "../../two-factor/totp";
import * as s from "../schema";
import type { Ctx, Plan, RestaurantStatus, Role } from "./context";
import { fixedToken, uid } from "./util";

/**
 * Organisations, restaurants and staff users of the local test world.
 * Everything else (floors, guests, bookings, loyalty …) hangs off these.
 */

export const STAFF_PASSWORD = "platzeo-local-staff";
export const GUEST_PASSWORD = "platzeo-local-guest";
/** Key of the platform admin's authenticator app, as one types it into the app. */
export const TWO_FACTOR_SECRET = "PLATZEOLOCALTESTWORLDADMINSECRET";

export const APP_URL = "http://localhost:3000";

type RestaurantInsert = typeof s.restaurants.$inferInsert;

export interface OrgDef {
  key: string;
  name: string;
  plan: Plan;
  billingEmail: string;
}

export const ORGS: OrgDef[] = [
  { key: "kette", name: "Wirtshausgruppe Rhein-Main GmbH", plan: "kette", billingEmail: "buchhaltung@wirtshausgruppe.test" },
  { key: "pro", name: "Hafenküche Betriebs GmbH", plan: "pro", billingEmail: "rechnung@hafenkueche.test" },
  { key: "starter", name: "Café Morgenrot UG (haftungsbeschränkt)", plan: "starter", billingEmail: "post@cafe-morgenrot.test" },
  // Unrelated tenant for cross-tenant isolation tests.
  { key: "other", name: "Nordlicht Gastro GmbH", plan: "pro", billingEmail: "billing@nordlicht-gastro.test" },
  // Single-restaurant organisations, named after their restaurant the way a
  // self-service signup ends up once the organisation is the billing entity.
  { key: "bistro", name: "Bistro Morgenstund", plan: "starter", billingEmail: "inhaber@bistro-morgenstund.test" },
  { key: "vesuvio", name: "Pizzeria Vesuvio", plan: "starter", billingEmail: "inhaber@pizzeria-vesuvio.test" },
  { key: "eiscafe", name: "Eiscafé Venezia", plan: "starter", billingEmail: "inhaber@eiscafe-venezia.test" },
  // No restaurants and no users: empty states and delete tests in /platform.
  { key: "empty", name: "Leerstand Immobilien & Gastronomie GmbH", plan: "starter", billingEmail: "info@leerstand.test" },
];

export function orgId(key: string): string {
  return uid("org", key);
}

export function restaurantId(key: string): string {
  return uid("restaurant", key);
}

export function userId(key: string): string {
  return uid("user", key);
}

export interface RestaurantDef {
  /** Also the slug. */
  key: string;
  name: string;
  org: string | null;
  plan: Plan;
  status: RestaurantStatus;
  /** One line for LOGINS.md: why this tenant exists. */
  special: string;
  /** Days since the tenant was created. */
  ageDays: number;
  settings: Partial<RestaurantInsert>;
}

const ALTE_MUEHLE_CUSTOM_FIELDS = [
  { label: "Kinderstuhl benötigt?", type: "select", required: true, options: ["Nein", "Ja, einen", "Ja, zwei"] },
  { label: "Allergien oder Unverträglichkeiten", type: "text", required: false },
  {
    label: "Wie haben Sie von uns erfahren?",
    type: "select",
    required: false,
    options: ["Empfehlung", "Google", "Instagram", "Vorbeigelaufen"],
  },
];

export function restaurantDefs(): RestaurantDef[] {
  return [
    {
      key: "alte-muehle",
      name: "Gasthaus Alte Mühle",
      org: "kette",
      plan: "kette",
      status: "active",
      ageDays: 420,
      special:
        "Full setup A. Stamp loyalty. Every optional form field and three custom fields, full-width hero with image, newsletter, terms. Request mode above 8 guests.",
      settings: {
        description:
          "Gutbürgerliche Küche in der alten Wassermühle am Mainufer. Hausgemachte Maultaschen, Wild aus dem Taunus und Apfelwein vom Fass.",
        address: "Mühlgasse 12, 60311 Frankfurt am Main",
        city: "Frankfurt am Main",
        phone: "+49 69 1234560",
        email: "reservierung@alte-muehle.test",
        ownerEmail: "kathrin.berger@wirtshausgruppe.test",
        primaryColor: "#7a4a21",
        logoUrl: "/logos/platzeo-icon-green.svg",
        heroImageUrl: "/photos/terrace-1600.webp",
        customDomain: "reservierung.alte-muehle.test",
        minAdvanceHours: 1,
        maxAdvanceDays: 90,
        slotIntervalMinutes: 30,
        defaultTurnoverMinutes: 90,
        turnoverByPartySize: { "1": 60, "2": 90, "3": 90, "4": 105, "5": 120, "6": 120, "7": 135, "8": 150 },
        bufferMinutes: 15,
        maxPartySize: 12,
        requestModeAbovePartySize: 8,
        confirmationMode: "instant",
        tableWarningMinutes: 20,
        themeMode: "light",
        fontFamily: "Playfair Display",
        cornerRadius: 12,
        buttonStyle: "filled",
        heroStyle: "fullwidth",
        customCss: ".booking-form h2 { letter-spacing: 0.01em; }",
        pageTitle: "Tisch reservieren in der Alten Mühle",
        welcomeText:
          "Schön, dass Sie da sind! Reservieren Sie Ihren Tisch in der Gaststube, im Wintergarten oder auf der Mainterrasse.",
        formHeading: "Ihre Reservierung",
        stepLabels: { step1: "Wann & wie viele", step2: "Ihre Angaben", step3: "Geschafft" },
        confirmationMsg: "Vielen Dank! Ihr Tisch ist reserviert. Wir freuen uns auf Ihren Besuch in der Alten Mühle.",
        pendingMsg:
          "Vielen Dank für Ihre Anfrage. Bei größeren Gruppen melden wir uns innerhalb von 24 Stunden persönlich bei Ihnen.",
        footerText: "Gasthaus Alte Mühle · Mühlgasse 12 · 60311 Frankfurt am Main · Ein Ruhetag pro Woche",
        bookingLanguage: "de",
        phoneVisible: true,
        notesVisible: true,
        occasionVisible: true,
        occasionOptions: ["Geburtstag", "Jubiläum", "Geschäftsessen", "Hochzeitstag", "Geburtstagsüberraschungsfeier"],
        customFields: ALTE_MUEHLE_CUSTOM_FIELDS,
        termsEnabled: true,
        termsUrl: "https://alte-muehle.test/agb",
        impressumUrl: "https://alte-muehle.test/impressum",
        privacyUrl: "https://alte-muehle.test/datenschutz",
        newsletterEnabled: true,
        newsletterLabel: "Ja, ich möchte den Mühlenbrief mit Veranstaltungen und saisonalen Angeboten erhalten.",
        guestCountStyle: "stepper",
        timeSlotStyle: "buttons",
        ogTitle: "Gasthaus Alte Mühle – Tisch reservieren",
        ogDescription: "Gutbürgerliche Küche in der alten Wassermühle am Mainufer.",
        ogImageUrl: "/photos/terrace-1600.webp",
      },
    },
    {
      key: "weinstube-rebstock",
      name: "Weinstube Zum Rebstock",
      org: "kette",
      plan: "kette",
      status: "active",
      ageDays: 300,
      special:
        "Request mode: every online booking starts as pending. Capacity counted in tables, theme follows the device (auto), compact hero, outlined buttons.",
      settings: {
        description: "Kleine Weinstube mit Rheingauer Rieslingen und kalter Küche.",
        address: "Kirchgasse 3, 65185 Wiesbaden",
        city: "Wiesbaden",
        phone: "+49 611 5550101",
        email: "post@weinstube-rebstock.test",
        ownerEmail: "kathrin.berger@wirtshausgruppe.test",
        primaryColor: "#6b1f3a",
        confirmationMode: "request",
        capacityUnit: "tables",
        slotIntervalMinutes: 30,
        maxPartySize: 10,
        themeMode: "auto",
        fontFamily: "Lora",
        cornerRadius: 0,
        buttonStyle: "outlined",
        heroStyle: "compact",
        pendingMsg: "Wir prüfen Ihre Anfrage und bestätigen sie per E-Mail.",
        timeSlotStyle: "dropdown",
      },
    },
    {
      key: "biergarten-am-see",
      name: "Biergarten am Langener Waldsee",
      org: "kette",
      plan: "kette",
      status: "active",
      ageDays: 250,
      special: "Booking page deactivated with a custom message (winter break). The admin area works as usual.",
      settings: {
        description: "Saisonbetrieb von April bis Oktober.",
        address: "Am Waldsee 1, 63225 Langen",
        city: "Langen",
        phone: "+49 6103 5550102",
        email: "hallo@biergarten-am-see.test",
        ownerEmail: "kathrin.berger@wirtshausgruppe.test",
        primaryColor: "#2f6b3a",
        bookingPageActive: false,
        deactivationMessage:
          "Wir sind in der Winterpause und nehmen ab dem 1. April wieder Reservierungen an. Bis dahin erreichen Sie uns unter hallo@biergarten-am-see.test.",
        maxPartySize: 20,
        defaultTurnoverMinutes: 120,
      },
    },
    {
      key: "hafenkueche",
      name: "Hafenküche",
      org: "pro",
      plan: "pro",
      status: "active",
      ageDays: 380,
      special:
        "Full setup B. Points loyalty. Dark theme, side-by-side hero with image, 15-minute slots, a shift that runs past midnight, e-mail verification required before a booking counts.",
      settings: {
        description: "Fisch, Krustentiere und Naturwein direkt an der Kaimauer. Abends Barbetrieb mit Billard und Dart.",
        address: "Große Elbstraße 141, 22767 Hamburg",
        city: "Hamburg",
        phone: "+49 40 5550103",
        email: "moin@hafenkueche.test",
        ownerEmail: "svenja.petersen@hafenkueche.test",
        primaryColor: "#0f4c5c",
        logoUrl: "/logos/platzeo-icon-white.svg",
        heroImageUrl: "/photos/pexels-boris-ivas-28180462-18823970.jpg",
        minAdvanceHours: 2,
        maxAdvanceDays: 60,
        slotIntervalMinutes: 15,
        defaultTurnoverMinutes: 105,
        turnoverByPartySize: { "1": 60, "2": 90, "6": 150 },
        bufferMinutes: 15,
        maxPartySize: 10,
        requestModeAbovePartySize: 6,
        requireEmailVerification: true,
        themeMode: "dark",
        fontFamily: "Space Grotesk",
        cornerRadius: 4,
        buttonStyle: "soft",
        heroStyle: "sidebyside",
        welcomeText: "Moin! Einen Platz an der Kaimauer gibt es nur mit Reservierung.",
        occasionVisible: true,
        occasionOptions: ["Geburtstag", "Date", "Feierabend"],
        guestCountStyle: "dropdown",
        timeSlotStyle: "list",
        impressumUrl: "https://hafenkueche.test/impressum",
        privacyUrl: "https://hafenkueche.test/datenschutz",
      },
    },
    {
      key: "grillhaus-feuerstelle",
      name: "Grillhaus Feuerstelle",
      org: "pro",
      plan: "pro",
      status: "suspended",
      ageDays: 200,
      special:
        "Suspended. Staff get 403 on restaurant endpoints. Has future reservations (the reminder cron still reminds their guests: decision B8) and an API key.",
      settings: {
        description: "Steaks und Burger vom Holzkohlegrill.",
        address: "Schanzenstraße 7, 20357 Hamburg",
        city: "Hamburg",
        phone: "+49 40 5550104",
        email: "kontakt@grillhaus-feuerstelle.test",
        ownerEmail: "inhaber@grillhaus-feuerstelle.test",
        primaryColor: "#8c2f1b",
      },
    },
    {
      key: "cafe-morgenrot",
      name: "Café Morgenrot",
      org: "starter",
      plan: "starter",
      status: "active",
      ageDays: 150,
      special:
        "Starter plan exactly at its monthly quota: 50 reservations in the current calendar month (by date and by created_at), all online and none cancelled.",
      settings: {
        description: "Frühstück bis 15 Uhr, hausgebackener Kuchen.",
        address: "Bergstraße 22, 69120 Heidelberg",
        city: "Heidelberg",
        phone: "+49 6221 5550105",
        email: "hallo@cafe-morgenrot.test",
        ownerEmail: "inhaberin@cafe-morgenrot.test",
        primaryColor: "#c2553f",
        defaultTurnoverMinutes: 60,
        bufferMinutes: 0,
        minAdvanceHours: 0,
        maxPartySize: 6,
        fontFamily: "DM Sans",
      },
    },
    {
      key: "green-fork",
      name: "The Green Fork",
      org: "other",
      plan: "pro",
      status: "active",
      ageDays: 220,
      special:
        "Unrelated organisation for cross-tenant tests. English booking page and e-mails. Has an inactive loyalty programme.",
      settings: {
        description: "Plant-based kitchen and natural wine bar in Prenzlauer Berg.",
        address: "Kastanienallee 48, 10119 Berlin",
        city: "Berlin",
        phone: "+49 30 5550106",
        email: "hello@green-fork.test",
        ownerEmail: "owner@green-fork.test",
        primaryColor: "#2e7d4f",
        bookingLanguage: "en",
        fontFamily: "DM Sans",
        cornerRadius: 16,
        pageTitle: "Book a table at The Green Fork",
        welcomeText: "Plant-based plates, natural wine and a sunny terrace. Book your table below.",
        formHeading: "Your booking",
        confirmationMsg: "Thank you! Your table is booked. See you soon at The Green Fork.",
        footerText: "The Green Fork · Kastanienallee 48 · 10119 Berlin",
        occasionVisible: true,
        occasionOptions: ["Birthday", "Anniversary", "Business dinner"],
        customFields: [{ label: "Dietary requirements", type: "text", required: false }],
        impressumUrl: "https://green-fork.test/imprint",
        privacyUrl: "https://green-fork.test/privacy",
      },
    },
    {
      key: "zum-loewen",
      name: "Gasthof Zum Löwen",
      org: null,
      plan: "starter",
      status: "setup",
      ageDays: 2,
      special:
        "Status setup and the one stand-alone restaurant without an organisation: created by the platform, nothing configured (no areas, tables or shifts). Its owner has a pending invite.",
      settings: {
        city: "Mainz",
        email: "ines.neumann@zum-loewen.test",
        ownerEmail: "ines.neumann@zum-loewen.test",
      },
    },
    {
      key: "bistro-morgenstund",
      name: "Bistro Morgenstund",
      org: "bistro",
      plan: "starter",
      status: "trial",
      ageDays: 13,
      special:
        "Trial that ends tomorrow at 12:00 (Berlin). Side-by-side hero selected but no hero image uploaded (the case the admin page warns about).",
      settings: {
        description: "Mittagstisch und Kaffee am Marktplatz.",
        address: "Marktplatz 5, 64283 Darmstadt",
        city: "Darmstadt",
        phone: "+49 6151 5550107",
        email: "inhaber@bistro-morgenstund.test",
        ownerEmail: "inhaber@bistro-morgenstund.test",
        heroStyle: "sidebyside",
        primaryColor: "#b8860b",
      },
    },
    {
      key: "pizzeria-vesuvio",
      name: "Pizzeria Vesuvio",
      org: "vesuvio",
      plan: "starter",
      status: "trial",
      ageDays: 17,
      special:
        "Trial expired three days ago. Staff get 403 \"Testphase abgelaufen\" everywhere except billing. Still has future reservations.",
      settings: {
        description: "Neapolitanische Pizza aus dem Holzofen.",
        address: "Bahnhofstraße 30, 55116 Mainz",
        city: "Mainz",
        phone: "+49 6131 5550108",
        email: "inhaber@pizzeria-vesuvio.test",
        ownerEmail: "inhaber@pizzeria-vesuvio.test",
        primaryColor: "#b22222",
      },
    },
    {
      key: "eiscafe-venezia",
      name: "Eiscafé Venezia",
      org: "eiscafe",
      plan: "starter",
      status: "active",
      ageDays: 120,
      special:
        "Starter plan over its quota: 62 reservations this calendar month, meant to be covered by one reservation pack (see \"Not in the database yet\").",
      settings: {
        description: "Eis aus eigener Herstellung seit 1978.",
        address: "Luisenplatz 4, 64283 Darmstadt",
        city: "Darmstadt",
        phone: "+49 6151 5550109",
        email: "inhaber@eiscafe-venezia.test",
        ownerEmail: "inhaber@eiscafe-venezia.test",
        primaryColor: "#d9477a",
        defaultTurnoverMinutes: 60,
        bufferMinutes: 0,
        minAdvanceHours: 0,
        maxPartySize: 8,
      },
    },
  ];
}

export interface UserDef {
  key: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  org: string | null;
  /** Order matters: the session uses the first membership row. */
  memberships: { restaurant: string; role: Role }[];
  /** false = account has not set a password yet (pending invite). */
  hasPassword?: boolean;
  lastLoginDaysAgo?: number;
  note: string;
}

export const USERS: UserDef[] = [
  {
    key: "admin",
    email: "admin@platzeo.test",
    firstName: "Paula",
    lastName: "Plattform",
    role: "platform_admin",
    org: null,
    memberships: [],
    lastLoginDaysAgo: 0,
    note: "Platform admin. No restaurant; reaches tenants through impersonation.",
  },
  {
    key: "orgKette",
    email: "gruppe@wirtshausgruppe.test",
    firstName: "Gerhard",
    lastName: "Wirth",
    role: "org_owner",
    org: "kette",
    memberships: [],
    lastLoginDaysAgo: 2,
    note: "Org owner of the kette organisation. No direct restaurant membership.",
  },
  {
    key: "kathrin",
    email: "kathrin.berger@wirtshausgruppe.test",
    firstName: "Kathrin",
    lastName: "Berger",
    role: "restaurant_owner",
    org: "kette",
    memberships: [
      { restaurant: "alte-muehle", role: "restaurant_owner" },
      { restaurant: "weinstube-rebstock", role: "restaurant_owner" },
      { restaurant: "biergarten-am-see", role: "restaurant_owner" },
    ],
    lastLoginDaysAgo: 0,
    note: "Owner with three restaurants. The session picks the first membership row (alte-muehle).",
  },
  {
    key: "muehleManager",
    email: "leitung@alte-muehle.test",
    firstName: "Mehmet",
    lastName: "Yıldırım",
    role: "manager",
    org: "kette",
    memberships: [{ restaurant: "alte-muehle", role: "manager" }],
    lastLoginDaysAgo: 1,
    note: "Manager. Also owns an expired password-reset link (negative test).",
  },
  {
    key: "muehleHost",
    email: "service@alte-muehle.test",
    firstName: "Lotte",
    lastName: "Grünewald",
    role: "host",
    org: "kette",
    memberships: [{ restaurant: "alte-muehle", role: "host" }],
    lastLoginDaysAgo: 0,
    note: "Host: floor operations only, no settings.",
  },
  {
    key: "jonas",
    email: "jonas.weber@wirtshausgruppe.test",
    firstName: "Jonas",
    lastName: "Weber",
    role: "manager",
    org: "kette",
    memberships: [
      { restaurant: "weinstube-rebstock", role: "manager" },
      { restaurant: "alte-muehle", role: "host" },
    ],
    lastLoginDaysAgo: 5,
    note: "Two restaurants with different roles: manager at weinstube-rebstock, host at alte-muehle. Account role is manager.",
  },
  {
    key: "muehleInvited",
    email: "neu.im.team@alte-muehle.test",
    firstName: "Noah",
    lastName: "Neuling",
    role: "host",
    org: "kette",
    memberships: [{ restaurant: "alte-muehle", role: "host" }],
    hasPassword: false,
    note: "Invited team member who has not accepted yet. Cannot log in; use the invite link.",
  },
  {
    key: "orgPro",
    email: "inhaber@hafenkueche.test",
    firstName: "Hinnerk",
    lastName: "Hansen",
    role: "org_owner",
    org: "pro",
    memberships: [],
    lastLoginDaysAgo: 7,
    note: "Org owner of the pro organisation (hafenkueche and the suspended grillhaus-feuerstelle).",
  },
  {
    key: "hafenOwner",
    email: "svenja.petersen@hafenkueche.test",
    firstName: "Svenja",
    lastName: "Petersen",
    role: "restaurant_owner",
    org: "pro",
    memberships: [{ restaurant: "hafenkueche", role: "restaurant_owner" }],
    lastLoginDaysAgo: 0,
    note: "Restaurant owner.",
  },
  {
    key: "hafenManager",
    email: "leitung@hafenkueche.test",
    firstName: "Tjark",
    lastName: "Brodersen",
    role: "manager",
    org: "pro",
    memberships: [{ restaurant: "hafenkueche", role: "manager" }],
    lastLoginDaysAgo: 3,
    note: "Manager.",
  },
  {
    key: "hafenHost",
    email: "tresen@hafenkueche.test",
    firstName: "Fenja",
    lastName: "Claußen",
    role: "host",
    org: "pro",
    memberships: [{ restaurant: "hafenkueche", role: "host" }],
    lastLoginDaysAgo: 20,
    note: "Host with a pending password reset. The old password still works until the link is used.",
  },
  {
    key: "grillOwner",
    email: "inhaber@grillhaus-feuerstelle.test",
    firstName: "Bernd",
    lastName: "Kohlhaas",
    role: "restaurant_owner",
    org: "pro",
    memberships: [{ restaurant: "grillhaus-feuerstelle", role: "restaurant_owner" }],
    lastLoginDaysAgo: 40,
    note: "Owner of the suspended restaurant. Login works, restaurant endpoints answer 403.",
  },
  {
    key: "cafeOwner",
    email: "inhaberin@cafe-morgenrot.test",
    firstName: "Rosa",
    lastName: "Morgenthal",
    role: "restaurant_owner",
    org: "starter",
    memberships: [{ restaurant: "cafe-morgenrot", role: "restaurant_owner" }],
    lastLoginDaysAgo: 1,
    note: "Owner of the starter restaurant that sits exactly at its quota.",
  },
  {
    key: "orgOther",
    email: "owner@nordlicht-gastro.test",
    firstName: "Nora",
    lastName: "Lindqvist",
    role: "org_owner",
    org: "other",
    memberships: [],
    lastLoginDaysAgo: 4,
    note: "Org owner of the unrelated organisation. Must never see kette/pro/starter data.",
  },
  {
    key: "forkOwner",
    email: "owner@green-fork.test",
    firstName: "Oliver",
    lastName: "Greenwood",
    role: "restaurant_owner",
    org: "other",
    memberships: [{ restaurant: "green-fork", role: "restaurant_owner" }],
    lastLoginDaysAgo: 0,
    note: "Owner in the unrelated organisation.",
  },
  {
    key: "forkHost",
    email: "host@green-fork.test",
    firstName: "Hattie",
    lastName: "Moss",
    role: "host",
    org: "other",
    memberships: [{ restaurant: "green-fork", role: "host" }],
    lastLoginDaysAgo: 6,
    note: "Host in the unrelated organisation.",
  },
  {
    key: "loewenOwner",
    email: "ines.neumann@zum-loewen.test",
    firstName: "Ines",
    lastName: "Neumann",
    role: "restaurant_owner",
    org: null,
    memberships: [{ restaurant: "zum-loewen", role: "restaurant_owner" }],
    hasPassword: false,
    note: "Owner of the setup restaurant, which has no organisation. Pending invite: cannot log in, use the invite link.",
  },
  {
    key: "bistroOwner",
    email: "inhaber@bistro-morgenstund.test",
    firstName: "Matthias",
    lastName: "Frühauf",
    role: "restaurant_owner",
    org: "bistro",
    memberships: [{ restaurant: "bistro-morgenstund", role: "restaurant_owner" }],
    lastLoginDaysAgo: 0,
    note: "Owner whose trial ends tomorrow.",
  },
  {
    key: "vesuvioOwner",
    email: "inhaber@pizzeria-vesuvio.test",
    firstName: "Salvatore",
    lastName: "Esposito",
    role: "restaurant_owner",
    org: "vesuvio",
    memberships: [{ restaurant: "pizzeria-vesuvio", role: "restaurant_owner" }],
    lastLoginDaysAgo: 4,
    note: "Owner whose trial has expired. Login works, restaurant endpoints answer 403 except billing.",
  },
  {
    key: "eisOwner",
    email: "inhaber@eiscafe-venezia.test",
    firstName: "Luca",
    lastName: "Bianchi",
    role: "restaurant_owner",
    org: "eiscafe",
    memberships: [{ restaurant: "eiscafe-venezia", role: "restaurant_owner" }],
    lastLoginDaysAgo: 2,
    note: "Owner of the starter restaurant that is over its quota.",
  },
  {
    key: "orphan",
    email: "ohne-restaurant@platzeo.test",
    firstName: "Olaf",
    lastName: "Ohneland",
    role: "host",
    org: null,
    memberships: [],
    note: "Host without any restaurant: restaurant endpoints answer 403 \"No restaurant assigned\".",
  },
];

/**
 * Users for roles that were added to the user_role enum after the original
 * five. Each one is seeded only when its role exists in schema.ts and in the
 * database (ctx.availableRoles), so the seed runs before and after that
 * migration. Restaurant-level roles get a membership at alte-muehle; roles
 * above the restaurant never carry one.
 */
/** A role name that the user_role enum of this checkout may not have yet. */
const laterRole = (name: string) => name as Role;

const LATER_ROLE_USERS: (Omit<UserDef, "role"> & { role: string })[] = [
  {
    key: "muehleAccountant",
    email: "buchhaltung@alte-muehle.test",
    firstName: "Birgit",
    lastName: "Buchner",
    role: "accountant",
    org: "kette",
    memberships: [{ restaurant: "alte-muehle", role: laterRole("accountant") }],
    lastLoginDaysAgo: 8,
    note: "Accountant at alte-muehle (billing, invoices and analytics, read-only).",
  },
  {
    key: "muehleService",
    email: "aushilfe@alte-muehle.test",
    firstName: "Samir",
    lastName: "Haddad",
    role: "service",
    org: "kette",
    memberships: [{ restaurant: "alte-muehle", role: laterRole("service") }],
    lastLoginDaysAgo: 1,
    note: "Service staff at alte-muehle (below host: today's reservations and tables, loyalty scan).",
  },
  {
    key: "muehleViewer",
    email: "kueche@alte-muehle.test",
    firstName: "Kai",
    lastName: "Kessler",
    role: "viewer",
    org: "kette",
    memberships: [{ restaurant: "alte-muehle", role: laterRole("viewer") }],
    lastLoginDaysAgo: 0,
    note: "Viewer at alte-muehle (read-only day plan, e.g. the kitchen screen).",
  },
  {
    key: "support",
    email: "support@platzeo.test",
    firstName: "Selma",
    lastName: "Support",
    role: "platform_support",
    org: null,
    memberships: [],
    lastLoginDaysAgo: 3,
    note: "Platform support: read-only above the restaurants, no membership.",
  },
];

/** The fixed users plus those whose later-added role this database knows. */
export function userDefs(ctx: Ctx): UserDef[] {
  const later = LATER_ROLE_USERS.filter((u) => ctx.availableRoles.has(u.role)).map((u) => ({ ...u, role: u.role as Role }));
  return [...USERS, ...later];
}

/** Plaintext of a seeded password_reset_tokens row. */
export function userTokenPlain(label: string): string {
  return fixedToken(`user-token:${label}`, 32);
}

export function seedOrganisations(ctx: Ctx) {
  const { clock, rows } = ctx;
  ORGS.forEach((org, i) => {
    const createdAt = clock.at(-(500 - i * 50), "10:00");
    rows.organisations.push({
      id: orgId(org.key),
      name: org.name,
      plan: org.plan,
      billingEmail: org.billingEmail,
      createdAt,
      updatedAt: createdAt,
    });
    ctx.manifest.ids.push({ group: "Organisations", label: `${org.key} · ${org.name} (${org.plan})`, id: orgId(org.key) });
  });
}

export function seedRestaurants(ctx: Ctx): RestaurantDef[] {
  const { clock, rows } = ctx;
  const defs = restaurantDefs();
  for (const def of defs) {
    const createdAt = clock.at(-def.ageDays, "09:30");
    rows.restaurants.push({
      id: restaurantId(def.key),
      orgId: def.org ? orgId(def.org) : null,
      slug: def.key,
      name: def.name,
      status: def.status,
      country: "DE",
      createdAt,
      updatedAt: createdAt,
      ...def.settings,
    });
    ctx.manifest.restaurants.push({
      key: def.key,
      id: restaurantId(def.key),
      slug: def.key,
      name: def.name,
      status: def.status,
      plan: def.plan,
      org: def.org,
      language: (def.settings.bookingLanguage as string | undefined) ?? "de",
      special: def.special,
    });
  }
  return defs;
}

export function seedUsers(ctx: Ctx) {
  const { clock, rows, manifest } = ctx;

  userDefs(ctx).forEach((u, i) => {
    const hasPassword = u.hasPassword !== false;
    const createdAt = clock.at(-(360 - i * 12), "08:00");
    rows.users.push({
      id: userId(u.key),
      orgId: u.org ? orgId(u.org) : null,
      firstName: u.firstName,
      lastName: u.lastName,
      // The app lower-cases e-mails before every lookup.
      email: u.email.toLowerCase(),
      passwordHash: hasPassword ? ctx.staffPasswordHash : ctx.unusablePasswordHash,
      role: u.role,
      // Accounts that never set a password still wait for their activation link.
      emailVerifiedAt: hasPassword ? createdAt : null,
      // 08:15 of today lies ahead when the seed runs early in the morning: a
      // login never lies after the seed's "now".
      lastLoginAt:
        u.lastLoginDaysAgo === undefined
          ? null
          : new Date(Math.min(clock.at(-u.lastLoginDaysAgo, "08:15").getTime(), clock.now.getTime())),
      createdAt,
      updatedAt: createdAt,
    });
    // Platform admins must have a two-factor login. One fixed secret for the
    // local world, so anybody can add it to an authenticator app.
    if (u.role === "platform_admin") {
      const key = twoFactorKey();
      if (key) {
        rows.userTwoFactor.push({
          userId: userId(u.key),
          secret: encryptSecret(fromBase32(TWO_FACTOR_SECRET), userId(u.key), key),
          enabledAt: createdAt,
          createdAt,
          updatedAt: createdAt,
        });
      }
    }
    u.memberships.forEach((m, j) => {
      rows.userRestaurants.push({
        userId: userId(u.key),
        restaurantId: restaurantId(m.restaurant),
        role: m.role,
        // Strictly increasing so "first membership" is stable in practice.
        createdAt: new Date(createdAt.getTime() + j * 60_000),
      });
    });
    manifest.users.push({
      id: userId(u.key),
      email: u.email,
      password: hasPassword ? STAFF_PASSWORD : null,
      role: u.role,
      name: `${u.firstName} ${u.lastName}`,
      org: u.org,
      memberships: u.memberships.map((m) => ({ slug: m.restaurant, role: m.role })),
      note: u.note,
    });
  });

  // Invite and reset links. Stored as SHA-256 like lib/account.ts does;
  // the plaintext goes into LOGINS.md.
  const tokens: {
    label: string;
    user: string;
    purpose: "invite" | "reset";
    expiresAt: Date;
    usedAt?: Date;
    createdAt: Date;
    path: string;
    note: string;
  }[] = [
    {
      label: "invite-loewen-owner",
      user: "loewenOwner",
      purpose: "invite",
      expiresAt: clock.inMinutes(72 * 60),
      createdAt: clock.minutesAgo(30),
      path: "/invite",
      note: "Valid invite for ines.neumann@zum-loewen.test (72 h from seeding).",
    },
    {
      label: "invite-muehle-host",
      user: "muehleInvited",
      purpose: "invite",
      expiresAt: clock.inMinutes(72 * 60),
      createdAt: clock.minutesAgo(90),
      path: "/invite",
      note: "Valid invite for neu.im.team@alte-muehle.test (72 h from seeding).",
    },
    {
      label: "reset-hafen-host",
      user: "hafenHost",
      purpose: "reset",
      // The app issues reset links for one hour. Seven days here so the link
      // is still usable when a tester gets to it.
      expiresAt: clock.inMinutes(7 * 24 * 60),
      createdAt: clock.minutesAgo(10),
      path: "/reset-password",
      note: "Valid password reset for tresen@hafenkueche.test (7 days from seeding; the app itself issues 1 h).",
    },
    {
      label: "reset-muehle-manager-expired",
      user: "muehleManager",
      purpose: "reset",
      expiresAt: clock.minutesAgo(26 * 60),
      createdAt: clock.minutesAgo(27 * 60),
      path: "/reset-password",
      note: "Expired reset link for leitung@alte-muehle.test. Must be rejected.",
    },
    {
      label: "invite-kathrin-used",
      user: "kathrin",
      purpose: "invite",
      expiresAt: clock.at(-357, "08:00"),
      usedAt: clock.at(-359, "19:42"),
      createdAt: clock.at(-360, "08:00"),
      path: "/invite",
      note: "Invite that was already used. Must be rejected.",
    },
  ];

  for (const t of tokens) {
    const plain = userTokenPlain(t.label);
    rows.passwordResetTokens.push({
      id: uid("user-token", t.label),
      userId: userId(t.user),
      token: hashToken(plain),
      purpose: t.purpose,
      expiresAt: t.expiresAt,
      usedAt: t.usedAt ?? null,
      createdAt: t.createdAt,
    });
    manifest.secrets.push({
      group: "Invite and password-reset links",
      label: t.label,
      value: `${APP_URL}${t.path}?token=${plain}`,
      note: t.note,
    });
  }
}
