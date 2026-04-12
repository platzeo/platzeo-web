export type PlatformPlan = "starter" | "pro" | "kette";
export type RestaurantStatus = "active" | "trial" | "suspended" | "setup";

export interface PlatformOrg {
  id: string;
  name: string;
  plan: PlatformPlan;
  restaurantCount: number;
  createdAt: string;
  billingEmail: string;
}

export interface PlatformRestaurant {
  id: string;
  slug: string;
  name: string;
  city: string;
  country: string;
  plan: PlatformPlan;
  status: RestaurantStatus;
  orgId: string | null;
  orgName: string | null;
  ownerEmail: string;
  reservationsThisMonth: number;
  createdAt: string;
  trialEndsAt: string | null;
  customDomain: string | null;
}

export interface PlatformUser {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  role: "platform_admin" | "org_owner" | "restaurant_owner" | "manager" | "host";
  restaurantCount: number;
  lastLoginAt: string;
  createdAt: string;
}

export const platformOrgs: PlatformOrg[] = [
  { id: "o1", name: "Bella Italia GmbH",         plan: "kette",   restaurantCount: 3, createdAt: "2024-03-15", billingEmail: "billing@bella-italia.de" },
  { id: "o2", name: "Asian Fusion Group",         plan: "pro",     restaurantCount: 2, createdAt: "2024-06-01", billingEmail: "admin@asian-fusion.de" },
  { id: "o3", name: "Burgerei Holding",           plan: "kette",   restaurantCount: 5, createdAt: "2023-11-20", billingEmail: "finance@burgerei.de" },
  { id: "o4", name: "Mediterranean Concepts",     plan: "pro",     restaurantCount: 2, createdAt: "2024-09-10", billingEmail: "office@med-concepts.de" },
];

export const platformRestaurants: PlatformRestaurant[] = [
  {
    id: "r1",  slug: "bella-italia-mitte",          name: "Bella Italia Mitte",       city: "Berlin",    country: "DE", plan: "kette",   status: "active",    orgId: "o1", orgName: "Bella Italia GmbH",    ownerEmail: "mitte@bella-italia.de",         reservationsThisMonth: 312, createdAt: "2024-03-15", trialEndsAt: null,         customDomain: "reservieren.bella-italia-mitte.de",
  },
  {
    id: "r2",  slug: "bella-italia-prenzlberg",     name: "Bella Italia Prenzlberg",  city: "Berlin",    country: "DE", plan: "kette",   status: "active",    orgId: "o1", orgName: "Bella Italia GmbH",    ownerEmail: "prenzl@bella-italia.de",        reservationsThisMonth: 278, createdAt: "2024-03-15", trialEndsAt: null,         customDomain: null,
  },
  {
    id: "r3",  slug: "bella-italia-hamburg",        name: "Bella Italia Hamburg",     city: "Hamburg",   country: "DE", plan: "kette",   status: "active",    orgId: "o1", orgName: "Bella Italia GmbH",    ownerEmail: "hh@bella-italia.de",            reservationsThisMonth: 194, createdAt: "2024-05-20", trialEndsAt: null,         customDomain: null,
  },
  {
    id: "r4",  slug: "sushi-zen-mitte",             name: "Sushi Zen Mitte",          city: "Berlin",    country: "DE", plan: "pro",     status: "active",    orgId: "o2", orgName: "Asian Fusion Group",   ownerEmail: "zen@sushizen.de",               reservationsThisMonth: 421, createdAt: "2024-06-01", trialEndsAt: null,         customDomain: "book.sushi-zen.de",
  },
  {
    id: "r5",  slug: "sushi-zen-hamburg",           name: "Sushi Zen Hamburg",        city: "Hamburg",   country: "DE", plan: "pro",     status: "active",    orgId: "o2", orgName: "Asian Fusion Group",   ownerEmail: "hh@sushizen.de",                reservationsThisMonth: 198, createdAt: "2024-08-12", trialEndsAt: null,         customDomain: null,
  },
  {
    id: "r6",  slug: "zum-goldenen-loewen",         name: "Zum Goldenen Löwen",       city: "München",   country: "DE", plan: "starter", status: "active",    orgId: null, orgName: null,                   ownerEmail: "info@goldener-loewen.de",       reservationsThisMonth: 87,  createdAt: "2024-07-03", trialEndsAt: null,         customDomain: null,
  },
  {
    id: "r7",  slug: "la-brasserie",                name: "La Brasserie",             city: "Frankfurt", country: "DE", plan: "pro",     status: "active",    orgId: null, orgName: null,                   ownerEmail: "book@la-brasserie.de",          reservationsThisMonth: 156, createdAt: "2024-04-18", trialEndsAt: null,         customDomain: "tisch.la-brasserie.de",
  },
  {
    id: "r8",  slug: "tapas-co",                    name: "Tapas & Co",               city: "Köln",      country: "DE", plan: "starter", status: "trial",     orgId: null, orgName: null,                   ownerEmail: "hola@tapasandco.de",            reservationsThisMonth: 23,  createdAt: "2025-04-01", trialEndsAt: "2025-04-15", customDomain: null,
  },
  {
    id: "r9",  slug: "the-rooftop",                 name: "The Rooftop",              city: "Berlin",    country: "DE", plan: "pro",     status: "trial",     orgId: null, orgName: null,                   ownerEmail: "hi@therooftop.berlin",          reservationsThisMonth: 41,  createdAt: "2025-03-28", trialEndsAt: "2025-04-11", customDomain: null,
  },
  {
    id: "r10", slug: "burger-haus-1",               name: "Burger Haus Hauptbahnhof", city: "München",   country: "DE", plan: "kette",   status: "active",    orgId: "o3", orgName: "Burgerei Holding",     ownerEmail: "hbf@burgerei.de",               reservationsThisMonth: 509, createdAt: "2023-11-20", trialEndsAt: null,         customDomain: null,
  },
  {
    id: "r11", slug: "burger-haus-2",               name: "Burger Haus Marienplatz",  city: "München",   country: "DE", plan: "kette",   status: "active",    orgId: "o3", orgName: "Burgerei Holding",     ownerEmail: "mp@burgerei.de",                reservationsThisMonth: 437, createdAt: "2023-11-20", trialEndsAt: null,         customDomain: null,
  },
  {
    id: "r12", slug: "osteria-vincenzo",             name: "Osteria Vincenzo",         city: "Stuttgart", country: "DE", plan: "starter", status: "setup",     orgId: null, orgName: null,                   ownerEmail: "vincenzo@osteria.de",           reservationsThisMonth: 0,   createdAt: "2025-04-10", trialEndsAt: "2025-04-24", customDomain: null,
  },
  {
    id: "r13", slug: "mezze-palace",                name: "Mezze Palace",             city: "Düsseldorf",country: "DE", plan: "pro",     status: "suspended", orgId: "o4", orgName: "Mediterranean Concepts",ownerEmail: "info@mezze-palace.de",          reservationsThisMonth: 0,   createdAt: "2024-09-10", trialEndsAt: null,         customDomain: null,
  },
];

export const platformUsers: PlatformUser[] = [
  { id: "u1", firstName: "Klaus",   lastName: "Wagner",    email: "k.wagner@bella-italia.de",   role: "org_owner",         restaurantCount: 3, lastLoginAt: "2025-04-11T08:30:00Z", createdAt: "2024-03-15" },
  { id: "u2", firstName: "Yuki",    lastName: "Tanaka",    email: "y.tanaka@sushizen.de",        role: "org_owner",         restaurantCount: 2, lastLoginAt: "2025-04-10T19:15:00Z", createdAt: "2024-06-01" },
  { id: "u3", firstName: "Hans",    lastName: "Brauer",    email: "h.brauer@goldener-loewen.de", role: "restaurant_owner",  restaurantCount: 1, lastLoginAt: "2025-04-09T11:00:00Z", createdAt: "2024-07-03" },
  { id: "u4", firstName: "Sophie",  lastName: "Laurent",   email: "s.laurent@la-brasserie.de",   role: "restaurant_owner",  restaurantCount: 1, lastLoginAt: "2025-04-11T07:45:00Z", createdAt: "2024-04-18" },
  { id: "u5", firstName: "Carlos",  lastName: "Mendez",    email: "c.mendez@tapasandco.de",      role: "restaurant_owner",  restaurantCount: 1, lastLoginAt: "2025-04-08T14:20:00Z", createdAt: "2025-04-01" },
  { id: "u6", firstName: "Anna",    lastName: "Richter",   email: "a.richter@bella-italia.de",   role: "manager",           restaurantCount: 2, lastLoginAt: "2025-04-11T09:00:00Z", createdAt: "2024-04-01" },
  { id: "u7", firstName: "Marco",   lastName: "Ferrari",   email: "m.ferrari@burgerei.de",       role: "org_owner",         restaurantCount: 5, lastLoginAt: "2025-04-10T17:30:00Z", createdAt: "2023-11-20" },
  { id: "u8", firstName: "Vincenzo",lastName: "Moretti",   email: "vincenzo@osteria.de",         role: "restaurant_owner",  restaurantCount: 1, lastLoginAt: "2025-04-10T22:10:00Z", createdAt: "2025-04-10" },
];

export const platformStats = {
  totalRestaurants:  platformRestaurants.length,
  activeRestaurants: platformRestaurants.filter(r => r.status === "active").length,
  trialRestaurants:  platformRestaurants.filter(r => r.status === "trial").length,
  totalReservationsThisMonth: platformRestaurants.reduce((s, r) => s + r.reservationsThisMonth, 0),
  revenueThisMonth: (
    platformRestaurants.filter(r => r.plan === "starter" && r.status === "active").length * 29 +
    platformRestaurants.filter(r => r.plan === "pro"     && r.status === "active").length * 79 +
    platformRestaurants.filter(r => r.plan === "kette"   && r.status === "active").length * (199 / platformOrgs.filter(o => o.plan === "kette").length || 1)
  ),
};
