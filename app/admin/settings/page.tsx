"use client";

import { Suspense, useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { AccountSettings } from "@/components/account/account-settings";
import { OpeningHoursEditor } from "@/components/admin/opening-hours-editor";
import { api } from "@/lib/api";
import type { AdminRestaurant, ShiftRow } from "@/lib/api-types";
import { ProfileForm } from "./profile-form";
import { BookingRulesForm } from "./booking-rules-form";
import { NotificationsForm } from "./notifications-form";
import { GuestMessages } from "./guest-messages";
import { DataExport } from "./data-export";
import { DataImport } from "./data-import";
import { useAccess } from "@/components/access-provider";
import { ADMIN_SETTINGS_TABS } from "@/lib/permissions/navigation";
import {
  SETTINGS_SECTIONS,
  SettingsNav,
  isSettingsTab,
  type SettingsTabId,
} from "@/components/admin/settings-nav";

// The sections, their labels and their order live in settings-nav.tsx, which
// the pages below this one (team, roles, API keys) share.
type Tab = SettingsTabId;

export default function SettingsPage() {
  return (
    <Suspense>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  // Tabs this person may use in the active restaurant. "Mein Konto" is
  // always there, so the list is never empty.
  const { canAny } = useAccess();
  const mayOpenTab = (id: string) => {
    const needed = ADMIN_SETTINGS_TABS[id] ?? [];
    return needed.length === 0 || canAny(needed);
  };
  const firstTab = SETTINGS_SECTIONS.map((s) => s.id).find(
    (id): id is Tab => isSettingsTab(id) && mayOpenTab(id),
  );
  const [activeTab, setActiveTab] = useState<Tab>(firstTab ?? "account");
  // Somebody who may only open "Mein Konto" has no restaurant profile here (V2M-A7).
  const subtitle = SETTINGS_SECTIONS.filter(({ id }) => mayOpenTab(id)).every(({ id }) => id === "account")
    ? "Ihr Konto"
    : "Restaurantprofil & Buchungskonfiguration";

  // The pages below this one and the first-steps guide link to a tab with
  // ?tab=<id>. Followed on arrival and whenever such a link is used while the
  // page is already open; the tab list itself only replaces the address.
  const wanted = useSearchParams().get("tab");
  useEffect(() => {
    if (isSettingsTab(wanted) && mayOpenTab(wanted)) setActiveTab(wanted);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wanted]);

  function selectTab(id: Tab) {
    setActiveTab(id);
    window.history.replaceState(null, "", `/admin/settings?tab=${id}`);
  }

  // The subscription tab moved to its own page. Old links (the pricing page
  // used to send people here with ?upgrade=<plan>) are passed on.
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    const plan = query.get("upgrade");
    if (plan === null && query.get("tab") !== "subscription") return;
    window.location.replace(`/admin/billing${plan ? `?plan=${encodeURIComponent(plan)}` : ""}`);
  }, []);
  const [restaurant, setRestaurant] = useState<AdminRestaurant | null>(null);
  const [shifts, setShifts] = useState<ShiftRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const [r, s] = await Promise.all([
          api.admin.getRestaurant(),
          api.admin.getShifts(),
        ]);
        if (cancelled) return;
        setRestaurant(r);
        setShifts(s || []);
      } catch (err: unknown) {
        if (!cancelled) setError((err instanceof Error && err.message) || "Fehler beim Laden");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    load();
    return () => { cancelled = true; };
  }, []);

  if (loading) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Einstellungen" subtitle={subtitle} />
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      </div>
    );
  }

  if (error && !restaurant) {
    return (
      <div className="flex-1 flex flex-col">
        <AdminHeader title="Einstellungen" subtitle={subtitle} />
        <div className="flex-1 flex items-center justify-center">
          <p className="text-sm text-[var(--color-error)]">{error}</p>
        </div>
      </div>
    );
  }

  // Loaded: the two returns above cover loading and a failed load.
  const r = restaurant as AdminRestaurant;

  return (
    <div className="flex-1 flex flex-col">
      <AdminHeader title="Einstellungen" subtitle={subtitle} />

      <div className="flex flex-col md:flex-row flex-1 min-h-0">
        <SettingsNav active={activeTab} onSelect={selectTab} />

        {/* Content */}
        {/* No overflow here: the page scrolls as a whole, and the save bars
            of the forms stick to its lower edge. */}
        <main className="flex-1 min-w-0 px-4 sm:px-8 py-6 sm:py-8">

          {/* ── Profile (name, contact, address, web address) ── */}
          {activeTab === "profile" && (
            <ProfileForm restaurant={r} onSaved={setRestaurant} />
          )}

          {/* ── Opening hours ── */}
          {activeTab === "hours" && (
            <OpeningHoursEditor
              initialShifts={shifts}
              onSaved={setShifts}
              restaurant={r}
              onRestaurantSaved={setRestaurant}
            />
          )}

          {/* ── Booking rules ── */}
          {activeTab === "booking" && (
            <BookingRulesForm restaurant={r} onSaved={setRestaurant} />
          )}

          {/* ── E-mail to the restaurant about online bookings ── */}
          {activeTab === "notifications" && <NotificationsForm />}

          {/* ── What guests are sent, and in whose words ── */}
          {activeTab === "messages" && <GuestMessages />}

          {/* ── Own account (name, login e-mail, password) ── */}
          {activeTab === "account" && <AccountSettings />}

          {/* ── Guests and reservations from another system ── */}
          {activeTab === "import" && <DataImport />}

          {/* ── Everything of the restaurant as one download (S3PR-05) ── */}
          {activeTab === "export" && <DataExport />}


        </main>
      </div>
    </div>
  );
}
