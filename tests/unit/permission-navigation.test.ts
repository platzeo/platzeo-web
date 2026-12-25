/**
 * What each role is offered in the admin's sidebar and in the settings, and
 * where it lands after the login. The browser test in access-shell.spec.ts
 * checks one role on screen.
 */
import { describe, expect, it } from "vitest";
import { SETTINGS_SECTIONS } from "@/components/admin/settings-nav";
import { ADMIN_NAV, ADMIN_SETTINGS_TABS, firstAdminPage, mayOpen } from "@/lib/permissions/navigation";
import { rolePermissions, type MembershipRole } from "@/lib/permissions/roles";

const ALL_NAV = [
  "Dashboard",
  "Kalender",
  "Reservierungen",
  "Veranstaltungen",
  "Aktivitäten",
  "Tische",
  "Gäste",
  "Analytics",
  "Buchungsseite",
  "Treueprogramm",
  "Gutscheine",
  "Staff App",
  "Abrechnung",
  "Zahlungen",
  "Einstellungen",
];

/** What each role is offered, and where it lands after the login. */
const ROLES: Array<{
  role: MembershipRole;
  label: string;
  nav: string[];
  home: string;
  settings: string[];
}> = [
  {
    role: "restaurant_owner",
    label: "Inhaber",
    nav: ALL_NAV,
    home: "/admin/dashboard",
    // Both hold `settings.profile` (the notification mails) and
    // `integrations.oauth.authorize` (connected applications). Only the
    // owner holds `settings.export`, the data export (S3PR-05).
    settings: ["Profil", "Öffnungszeiten", "Buchungseinstellungen", "Benachrichtigungen", "Nachrichten an Gäste", "Gutscheine", "Tische & Raumplan", "Team", "Rollen", "Verbindungen", "Datenimport", "Datenexport", "Mein Konto"],
  },
  {
    role: "manager",
    label: "Manager",
    nav: ALL_NAV.filter((n) => n !== "Abrechnung" && n !== "Zahlungen"),
    home: "/admin/dashboard",
    // Both hold `settings.profile` (the notification mails) and
    // `integrations.oauth.authorize` (connected applications).
    settings: ["Profil", "Öffnungszeiten", "Buchungseinstellungen", "Benachrichtigungen", "Nachrichten an Gäste", "Gutscheine", "Tische & Raumplan", "Team", "Rollen", "Verbindungen", "Datenimport", "Mein Konto"],
  },
  {
    role: "host",
    label: "Empfang",
    nav: ["Dashboard", "Kalender", "Reservierungen", "Veranstaltungen", "Aktivitäten", "Tische", "Gäste", "Analytics", "Treueprogramm", "Gutscheine", "Einstellungen"],
    home: "/admin/dashboard",
    settings: ["Verbindungen", "Mein Konto"],
  },
  {
    role: "service",
    label: "Service",
    nav: ["Dashboard", "Kalender", "Reservierungen", "Tische", "Gutscheine", "Einstellungen"],
    home: "/admin/dashboard",
    settings: ["Verbindungen", "Mein Konto"],
  },
  {
    role: "viewer",
    label: "Nur ansehen",
    nav: ["Dashboard", "Kalender", "Reservierungen", "Tische", "Einstellungen"],
    home: "/admin/dashboard",
    settings: ["Verbindungen", "Mein Konto"],
  },
  {
    role: "accountant",
    label: "Buchhaltung",
    nav: ["Analytics", "Abrechnung", "Zahlungen", "Einstellungen"],
    home: "/admin/analytics",
    settings: ["Mein Konto"],
  },
];

describe("the admin menu per role", () => {
  it.each(ROLES)("$label is offered what the role may open and nothing else", ({ role, nav, home, settings }) => {
    const held = rolePermissions(role);
    // "Aktivität" is a newer entry with rules of its own.
    const offered = ADMIN_NAV.filter((e) => mayOpen(e, held)).map((e) => e.label).filter((l) => l !== "Aktivität");
    expect(offered).toEqual(nav);
    expect(firstAdminPage(held)).toBe(home);
    expect(SETTINGS_SECTIONS.filter((s) => mayOpen({ anyOf: ADMIN_SETTINGS_TABS[s.id] }, held)).map((s) => s.label)).toEqual(settings);
  });
});
