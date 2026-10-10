"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Check, Circle } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { missingLegalLinks } from "@/lib/organisation/legal-links";
import type { SetupState, SetupStep } from "@/lib/organisation/setup";

const HIDDEN_KEY = "platzeo_setup_guide_hidden";

// The step links and "Ausblenden" stand alone in their row: on a phone and
// on any touch screen they get the 44 px a finger needs (V2A-204). Links
// inside a sentence stay as they are.
const TOUCH_TARGET =
  "max-sm:inline-flex max-sm:min-h-11 max-sm:items-center pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";

const STEP_TEXT: Record<SetupStep, { open: string; done: string; href: string }> = {
  hours: {
    open: "Öffnungszeiten eintragen",
    done: "Öffnungszeiten sind eingetragen",
    href: "/admin/settings?tab=hours",
  },
  tables: {
    open: "Mindestens einen Tisch anlegen",
    done: "Tische sind angelegt",
    href: "/admin/settings/tables",
  },
  bookingPage: {
    open: "Buchungsseite einschalten",
    done: "Die Buchungsseite ist eingeschaltet",
    href: "/admin/booking-page",
  },
};

function hiddenFor(restaurantId: string): boolean {
  try {
    return window.localStorage.getItem(`${HIDDEN_KEY}:${restaurantId}`) === "1";
  } catch {
    return false;
  }
}

/**
 * First steps of a restaurant that cannot take online bookings yet: opening
 * hours, a table, and for a restaurant in setup the switch that puts the
 * booking page online (decision B19). Shown above every admin page to the
 * people who can do these things, until everything is done. The same guide
 * for a restaurant that was just added and for one that just signed up.
 */
export function SetupGuide() {
  const pathname = usePathname() ?? "";
  const { overview, can } = useAccess();
  const restaurantId = overview.restaurant?.id ?? null;
  const maySetUp = can("settings.booking_page");
  // `emailVerified`: whether the person looking may switch the page on yet
  // (a signup waits for the confirmation of its address).
  const [state, setState] = useState<(SetupState & { emailVerified?: boolean }) | null>(null);
  const [hidden, setHidden] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [wentLive, setWentLive] = useState<string | null>(null);
  // Asked once more in the line that confirms going live: after that the
  // guide is gone.
  const legalMissing = state ? missingLegalLinks(state) : null;
  const legalPlural = !!state && !state.hasImprintLink && !state.hasPrivacyLink;

  useEffect(() => {
    if (!maySetUp || !restaurantId) return;
    let cancelled = false;
    setHidden(hiddenFor(restaurantId));
    const load = async () => {
      try {
        const res = await fetch("/api/admin/setup", { credentials: "include", cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as SetupState & { emailVerified?: boolean };
        if (!cancelled) setState(data);
      } catch {
        // The guide is an extra; a failed request must not disturb the page.
      }
    };
    void load();
    // A step is finished on another page or in another tab.
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", onFocus);
    };
  }, [maySetUp, restaurantId, pathname]);

  // The confirmation stays until the person moves on.
  useEffect(() => setWentLive(null), [pathname]);

  if (!maySetUp || !restaurantId) return null;

  if (wentLive) {
    return (
      <div
        role="status"
        data-testid="setup-guide-done"
        className="flex-shrink-0 bg-[var(--color-surface-container-low)] px-4 py-2.5 text-sm leading-snug text-[var(--color-on-surface)] sm:px-8"
        style={{ borderLeft: "4px solid var(--color-primary)" }}
      >
        Die Buchungsseite ist eingeschaltet. Gäste können jetzt unter {wentLive}.platzeo.de reservieren.
        {legalMissing && (
          <>
            {" "}
            Auf der Seite {legalPlural ? "fehlen" : "fehlt"} noch {legalMissing}:{" "}
            <Link href="/admin/booking-page" className="font-medium text-[var(--color-primary)] hover:underline">
              unter Buchungsseite, „Inhalte &amp; Texte“ eintragen
            </Link>
            .
          </>
        )}
      </div>
    );
  }

  const steps = state?.steps ?? null;
  if (!state || !steps || hidden) return null;

  const open = steps.filter((s) => !s.done);
  const prerequisitesDone = state.hasHours && state.hasTables;
  const awaitsEmail = state.emailVerified === false;

  async function goLive() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingPageActive: true }),
      });
      const body = (await res.json().catch(() => null)) as (SetupState & { error?: string }) | null;
      if (!res.ok || !body) {
        throw new Error(body?.error ?? "Die Buchungsseite konnte nicht eingeschaltet werden.");
      }
      setState(body);
      setWentLive(body.slug);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Die Buchungsseite konnte nicht eingeschaltet werden.");
    } finally {
      setBusy(false);
    }
  }

  function hide() {
    try {
      window.localStorage.setItem(`${HIDDEN_KEY}:${restaurantId}`, "1");
    } catch {
      // Without storage it is hidden until the next page load.
    }
    setHidden(true);
  }

  return (
    <section
      aria-labelledby="setup-guide-heading"
      data-testid="setup-guide"
      className="flex-shrink-0 bg-[var(--color-surface-container-low)] px-4 py-4 sm:px-8"
      style={{ borderLeft: "4px solid var(--color-primary)" }}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 id="setup-guide-heading" className="text-sm font-medium text-[var(--color-on-surface)]">
          {open.length === 1
            ? "Noch ein Schritt, bis Gäste online reservieren können"
            : `Noch ${open.length} Schritte, bis Gäste online reservieren können`}
        </h2>
        <button
          type="button"
          onClick={hide}
          className={`text-xs text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] hover:underline cursor-pointer ${TOUCH_TARGET}`}
        >
          Ausblenden
        </button>
      </div>
      <ul className="mt-2 space-y-1.5">
        {steps.map((step) => {
          const text = STEP_TEXT[step.id];
          const waits = step.id === "bookingPage" && !step.done && (!prerequisitesDone || awaitsEmail);
          return (
            <li
              key={step.id}
              className={`flex gap-2 text-sm leading-snug ${
                step.done || waits ? "items-start" : "items-start max-sm:items-center pointer-coarse:items-center"
              }`}
              data-step={step.id}
              data-done={step.done}
            >
              {step.done ? (
                <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-[var(--color-primary)]" aria-hidden />
              ) : (
                <Circle
                  className={`h-4 w-4 flex-shrink-0 text-[var(--color-outline)] ${
                    waits ? "mt-0.5" : "mt-0.5 max-sm:mt-0 pointer-coarse:mt-0"
                  }`}
                  aria-hidden
                />
              )}
              {step.done ? (
                <span className="text-[var(--color-on-surface-variant)]">{text.done}</span>
              ) : waits ? (
                <span className="text-[var(--color-on-surface-variant)]">
                  {text.open}, sobald{" "}
                  {!prerequisitesDone && awaitsEmail
                    ? "Öffnungszeiten und Tische eingetragen sind und Sie Ihre E-Mail-Adresse bestätigt haben"
                    : awaitsEmail
                      ? "Sie Ihre E-Mail-Adresse mit dem Link aus unserer E-Mail bestätigt haben"
                      : "Öffnungszeiten und Tische eingetragen sind"}
                </span>
              ) : step.id === "bookingPage" ? (
                <button
                  type="button"
                  onClick={goLive}
                  disabled={busy}
                  className={`font-medium text-[var(--color-primary)] hover:underline disabled:opacity-60 cursor-pointer text-left ${TOUCH_TARGET}`}
                >
                  {busy ? "Wird eingeschaltet …" : text.open}
                </button>
              ) : (
                <Link href={text.href} className={`font-medium text-[var(--color-primary)] hover:underline ${TOUCH_TARGET}`}>
                  {text.open}
                </Link>
              )}
            </li>
          );
        })}
      </ul>
      {!state.hasContact && (
        <p className="mt-2 text-sm leading-snug text-[var(--color-on-surface-variant)]">
          Gäste können Sie noch nicht erreichen: Im{" "}
          <Link href="/admin/settings?tab=profile" className="font-medium text-[var(--color-primary)] hover:underline">
            Profil
          </Link>{" "}
          fehlen Telefonnummer und E-Mail-Adresse Ihres Restaurants.
        </p>
      )}
      {legalMissing && (
        <p className="mt-2 text-sm leading-snug text-[var(--color-on-surface-variant)]" data-testid="setup-guide-legal">
          Auf Ihrer Buchungsseite {legalPlural ? "fehlen" : "fehlt"} noch {legalMissing}. Tragen Sie{" "}
          {legalPlural ? "sie" : "ihn"} unter{" "}
          <Link href="/admin/booking-page" className="font-medium text-[var(--color-primary)] hover:underline">
            Buchungsseite, „Inhalte &amp; Texte“
          </Link>{" "}
          ein. Einschalten können Sie die Seite auch ohne.
        </p>
      )}
      {error && (
        <p role="alert" className="mt-2 text-sm text-[var(--color-error)]">
          {error}
        </p>
      )}
    </section>
  );
}
