"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PLANS } from "@/lib/billing/plans";
import { slugFromName } from "@/lib/organisation/restaurant-input";
import type { OrganisationOverviewData } from "@/lib/organisation/overview";

const SUPPORT_MAIL = "support@platzeo.de";
const TOP_LIMIT = Math.max(...Object.values(PLANS).map((p) => p.restaurantLimit));

type Form = { name: string; slug: string; address: string; city: string; phone: string };

type Limit = {
  plan: string;
  limit: number;
  count: number;
};

type LoadState =
  | { kind: "loading" }
  | { kind: "error"; message: string }
  | { kind: "no-organisation" }
  /** `limit` is set when the plan has no free place. */
  | { kind: "ready"; data: OrganisationOverviewData; limit: Limit | null };

const restaurantWord = (n: number) => (n === 1 ? "Restaurant" : "Restaurants");

/** The plan is full: what it includes, and where to change it. */
function PlanFull({ limit, data }: { limit: Limit; data: OrganisationOverviewData }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // The billing page lives in the restaurant admin: open it in the oldest
  // restaurant that is not locked.
  const target = data.locations.find((l) => !l.locked) ?? null;
  const topPlan = limit.limit >= TOP_LIMIT;

  async function openBilling() {
    if (!target) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/me/restaurant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId: target.id }),
      });
      if (!res.ok) throw new Error();
      // A full load: the admin reads the active restaurant on the server.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/admin/billing");
    } catch {
      setError("Die Abrechnung konnte nicht geöffnet werden. Bitte versuchen Sie es erneut.");
      setBusy(false);
    }
  }

  return (
    <div className="max-w-lg" data-testid="add-restaurant-limit">
      <h2 className="font-display text-2xl font-semibold text-[var(--color-on-surface)]">
        Ihr Tarif ist ausgeschöpft
      </h2>
      <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
        Der Tarif {limit.plan} umfasst {limit.limit} {restaurantWord(limit.limit)}, und{" "}
        {limit.count === 1 ? "eines ist" : `${limit.count} sind`} bereits angelegt.{" "}
        {topPlan ? (
          <>
            Mehr Restaurants sind in keinem Tarif enthalten. Schreiben Sie an{" "}
            <a href={`mailto:${SUPPORT_MAIL}`} className="text-[var(--color-primary)] hover:underline">
              {SUPPORT_MAIL}
            </a>
            , wir finden eine Lösung für Sie.
          </>
        ) : (
          "Für ein weiteres Restaurant brauchen Sie einen höheren Tarif. Den wählen Sie auf der Seite Abrechnung; der Wechsel gilt sofort."
        )}
      </p>
      {error && (
        <p role="alert" className="mt-4 text-sm text-[var(--color-error)]">
          {error}
        </p>
      )}
      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
        {!topPlan && target && (
          <Button onClick={openBilling} disabled={busy}>
            {busy ? "Wird geöffnet …" : "Zur Abrechnung"}
          </Button>
        )}
        {/* /platform picks the start page: the overview, or the one restaurant. */}
        <Link href="/platform" className="inline-flex items-center pointer-coarse:min-h-11 text-sm text-[var(--color-primary)] hover:underline">
          Zurück
        </Link>
      </div>
    </div>
  );
}

/**
 * "Restaurant hinzufügen" for an organisation owner (decision B19). Reached
 * from the organisation overview and from the restaurant switcher.
 */
export function AddRestaurant() {
  const [state, setState] = useState<LoadState>({ kind: "loading" });
  const [form, setForm] = useState<Form>({ name: "", slug: "", address: "", city: "", phone: "" });
  // Until the owner types an address, it follows the name.
  const [slugEdited, setSlugEdited] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/platform/my-organisation", { credentials: "include" });
        if (cancelled) return;
        if (res.status === 403 || res.status === 404) {
          setState({ kind: "no-organisation" });
          return;
        }
        if (!res.ok) throw new Error();
        const data = (await res.json()) as OrganisationOverviewData;
        const { count, limit } = data.billing.restaurants;
        setState({
          kind: "ready",
          data,
          limit: limit != null && count >= limit ? { plan: data.billing.plan.name, limit, count } : null,
        });
      } catch {
        if (!cancelled) setState({ kind: "error", message: "Die Seite konnte nicht geladen werden." });
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  function set<K extends keyof Form>(key: K, value: string) {
    setForm((f) => {
      const next = { ...f, [key]: value };
      if (key === "name" && !slugEdited) next.slug = slugFromName(value);
      return next;
    });
    setErrors((e) => {
      if (!e[key] && !(key === "name" && e.slug)) return e;
      const next = { ...e };
      delete next[key];
      if (key === "name" && !slugEdited) delete next.slug;
      return next;
    });
  }

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (saving || state.kind !== "ready") return;
    setSaving(true);
    setSubmitError(null);
    setErrors({});
    try {
      const res = await fetch("/api/platform/my-organisation/restaurants", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: form.name,
          slug: form.slug,
          address: form.address,
          city: form.city,
          phone: form.phone,
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: string;
        code?: string;
        errors?: Record<string, string>;
        limit?: number;
        plan?: string;
      } | null;
      if (res.status === 201) {
        // The route made the new restaurant the active one. A full load: the
        // admin reads the active restaurant on the server.
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/admin/dashboard");
        return;
      }
      if (body?.code === "RESTAURANT_LIMIT_REACHED" && body.limit != null) {
        // Somebody else added one in the meantime, or the plan changed.
        setState({
          kind: "ready",
          data: state.data,
          limit: {
            plan: body.plan ?? state.data.billing.plan.name,
            limit: body.limit,
            count: Math.max(body.limit, state.data.billing.restaurants.count),
          },
        });
        return;
      }
      if (body?.errors) setErrors(body.errors);
      if (!body?.errors || Object.keys(body.errors).length === 0) {
        setSubmitError(body?.error ?? "Das Restaurant konnte nicht angelegt werden. Bitte versuchen Sie es erneut.");
      }
    } catch {
      setSubmitError("Das Restaurant konnte nicht angelegt werden. Bitte prüfen Sie Ihre Verbindung.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="flex-1 flex flex-col">
      <header className="px-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">
          Restaurant hinzufügen
        </h1>
        {state.kind === "ready" && (
          <p className="mt-0.5 text-xs text-[var(--color-on-surface-variant)] break-words">
            {state.data.organisation.name}
          </p>
        )}
      </header>

      {state.kind === "loading" && (
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" aria-label="Wird geladen" />
        </div>
      )}

      {state.kind === "error" && (
        <div className="flex-1 flex items-center justify-center px-6">
          <p role="alert" className="text-sm text-[var(--color-error)]">
            {state.message}
          </p>
        </div>
      )}

      {state.kind === "no-organisation" && (
        <main className="flex-1 px-4 sm:px-8 py-10 sm:py-16">
          <div className="max-w-lg">
            <h2 className="font-display text-2xl font-semibold text-[var(--color-on-surface)]">
              Ihr Konto gehört zu keiner Organisation
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
              Ein Restaurant wird immer in einer Organisation angelegt. Bitte wenden Sie sich an{" "}
              <a href={`mailto:${SUPPORT_MAIL}`} className="text-[var(--color-primary)] hover:underline">
                {SUPPORT_MAIL}
              </a>
              , damit wir das für Sie einrichten.
            </p>
          </div>
        </main>
      )}

      {state.kind === "ready" && (
        <main className="flex-1 px-4 sm:px-8 py-8 sm:py-10">
          {state.limit ? (
            <PlanFull limit={state.limit} data={state.data} />
          ) : (
            <form onSubmit={submit} noValidate className="max-w-lg" data-testid="add-restaurant-form">
              <p className="text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                {state.data.billing.restaurants.limit == null
                  ? "Für Ihre Organisation gilt keine Begrenzung der Restaurants."
                  : `Ihr Tarif ${state.data.billing.plan.name} umfasst ${state.data.billing.restaurants.limit} ${restaurantWord(state.data.billing.restaurants.limit)}, ${state.data.billing.restaurants.count === 0 ? "noch ist keines" : state.data.billing.restaurants.count === 1 ? "eines ist" : `${state.data.billing.restaurants.count} sind`} angelegt.`}{" "}
                Das neue Restaurant startet ohne Buchungsseite. Sie schalten sie ein, sobald
                Öffnungszeiten und Tische eingetragen sind.
              </p>

              <div className="mt-8 space-y-6">
                <Input
                  id="add-restaurant-name"
                  label="Name des Restaurants"
                  value={form.name}
                  onChange={(e) => set("name", e.target.value)}
                  autoComplete="organization"
                  maxLength={255}
                  required
                  error={errors.name}
                />
                <div>
                  <Input
                    id="add-restaurant-slug"
                    label="Web-Adresse"
                    value={form.slug}
                    onChange={(e) => {
                      setSlugEdited(true);
                      set("slug", e.target.value.toLowerCase());
                    }}
                    autoCapitalize="none"
                    autoCorrect="off"
                    spellCheck={false}
                    maxLength={63}
                    required
                    aria-describedby="add-restaurant-slug-hint"
                    error={errors.slug}
                  />
                  <p
                    id="add-restaurant-slug-hint"
                    className="mt-1.5 text-xs leading-relaxed text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]"
                  >
                    Ihre Buchungsseite: {form.slug || "ihr-restaurant"}.platzeo.de. Kleinbuchstaben,
                    Ziffern und Bindestriche.
                  </p>
                </div>
                <Input
                  id="add-restaurant-address"
                  label="Straße und Hausnummer"
                  value={form.address}
                  onChange={(e) => set("address", e.target.value)}
                  autoComplete="street-address"
                  maxLength={500}
                  error={errors.address}
                />
                <Input
                  id="add-restaurant-city"
                  label="Ort"
                  value={form.city}
                  onChange={(e) => set("city", e.target.value)}
                  autoComplete="address-level2"
                  maxLength={255}
                  error={errors.city}
                />
                <Input
                  id="add-restaurant-phone"
                  label="Telefon"
                  type="tel"
                  value={form.phone}
                  onChange={(e) => set("phone", e.target.value)}
                  autoComplete="tel"
                  maxLength={50}
                  error={errors.phone}
                />
              </div>

              {submitError && (
                <p role="alert" className="mt-6 text-sm text-[var(--color-error)]">
                  {submitError}
                </p>
              )}

              <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
                <Button type="submit" disabled={saving}>
                  {saving ? "Wird angelegt …" : "Restaurant anlegen"}
                </Button>
                <Link href="/platform" className="inline-flex items-center pointer-coarse:min-h-11 text-sm text-[var(--color-primary)] hover:underline">
                  Abbrechen
                </Link>
              </div>
            </form>
          )}
        </main>
      )}
    </div>
  );
}
