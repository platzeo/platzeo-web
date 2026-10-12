"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { ChevronLeft, Check, Building2, Settings, Armchair } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { api } from "@/lib/api";
import type { OrganisationListItem } from "@/lib/api-types";
import { PLAN_LIST, formatEur } from "@/lib/billing/plans";
import { cn } from "@/lib/utils";
import { restaurantCreateSchema, zodFieldErrors } from "@/lib/validations";

type Step = "profile" | "config" | "review";

interface NewRestaurantForm {
  name: string;
  slug: string;
  city: string;
  country: string;
  address: string;
  phone: string;
  email: string;
  ownerFirstName: string;
  ownerLastName: string;
  ownerEmail: string;
  plan: string;
  orgId: string;
  confirmationMode: string;
  slotInterval: string;
  defaultTurnover: string;
  maxPartySize: string;
}

const STEPS: { id: Step; label: string; icon: React.ElementType }[] = [
  { id: "profile", label: "Profil",         icon: Building2 },
  { id: "config",  label: "Konfiguration",  icon: Settings },
  { id: "review",  label: "Überprüfung",    icon: Check },
];

const COUNTRIES = [
  { value: "DE", label: "Deutschland" },
  { value: "AT", label: "Österreich" },
  { value: "CH", label: "Schweiz" },
];

const PLANS = PLAN_LIST.map((p) => ({ value: p.id, label: `${p.name} · ${formatEur(p.priceCents)}/Monat` }));

function slugify(name: string) {
  return name
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function ReviewRow({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-4 py-2.5 border-b border-[var(--color-surface-container-low)] last:border-0 text-sm">
      <span className="text-[var(--color-on-surface-variant)] flex-shrink-0">{label}</span>
      <span className="text-[var(--color-on-surface)] font-medium text-right">{value || "-"}</span>
    </div>
  );
}

export default function NewRestaurantPage() {
  const router = useRouter();
  const [step, setStep] = useState<Step>("profile");
  const [submitted, setSubmitted] = useState(false);
  const [orgs, setOrgs] = useState<OrganisationListItem[]>([]);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const [createdId, setCreatedId] = useState<string | null>(null);
  const [ownerResult, setOwnerResult] = useState<{ created: boolean; emailSent: boolean } | null>(null);

  const [form, setForm] = useState<NewRestaurantForm>({
    name: "", slug: "", city: "", country: "DE", address: "",
    phone: "", email: "", ownerFirstName: "", ownerLastName: "", ownerEmail: "",
    plan: "starter", orgId: "", confirmationMode: "instant",
    slotInterval: "30", defaultTurnover: "90", maxPartySize: "8",
  });
  const [errors, setErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    api.platform.getOrganisations().then((data) => setOrgs(data || [])).catch(() => {});
  }, []);

  function set(field: keyof NewRestaurantForm, value: string) {
    setForm((f) => ({
      ...f,
      [field]: value,
      ...(field === "name" ? { slug: slugify(value) } : {}),
    }));
    setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
  }

  function validateField(field: string) {
    const result = restaurantCreateSchema.safeParse(form);
    if (result.success) {
      setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
    } else {
      const err = result.error.issues.find((i) => i.path[0] === field);
      if (err) {
        setErrors((e) => ({ ...e, [field]: err.message }));
      } else {
        setErrors((e) => { const n = { ...e }; delete n[field]; return n; });
      }
    }
  }

  function validateProfileStep(): boolean {
    const result = restaurantCreateSchema.safeParse(form);
    if (result.success) {
      setErrors({});
      return true;
    }
    const profileFields = ["name", "slug", "city", "country", "ownerFirstName", "ownerLastName", "ownerEmail"];
    const allErrors = zodFieldErrors(result.error);
    const filtered: Record<string, string> = {};
    for (const f of profileFields) {
      if (allErrors[f]) filtered[f] = allErrors[f];
    }
    setErrors(filtered);
    return Object.keys(filtered).length === 0;
  }

  const currentIndex = STEPS.findIndex((s) => s.id === step);

  function next() {
    const order: Step[] = ["profile", "config", "review"];
    const i = order.indexOf(step);
    if (i < order.length - 1) setStep(order[i + 1]);
  }

  function back() {
    const order: Step[] = ["profile", "config", "review"];
    const i = order.indexOf(step);
    if (i > 0) setStep(order[i - 1]);
  }

  async function handleCreate() {
    setSubmitError(null);
    try {
      const created = await api.platform.createRestaurant({
        name: form.name,
        slug: form.slug,
        city: form.city,
        country: form.country,
        address: form.address,
        phone: form.phone,
        email: form.email,
        ownerEmail: form.ownerEmail,
        ownerFirstName: form.ownerFirstName,
        ownerLastName: form.ownerLastName,
        plan: form.plan,
        orgId: form.orgId || null,
        slotIntervalMinutes: parseInt(form.slotInterval),
        defaultTurnoverMinutes: parseInt(form.defaultTurnover),
        maxPartySize: parseInt(form.maxPartySize),
        confirmationMode: form.confirmationMode,
      });
      setSubmitted(true);
      setCreatedId(created.id);
      setOwnerResult(created.owner ?? null);
    } catch (err: unknown) {
      setSubmitError((err instanceof Error && err.message) || "Fehler beim Erstellen");
    }
  }

  if (submitted) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center gap-6 px-8">
        <div className="w-16 h-16 rounded-full gradient-primary flex items-center justify-center">
          <Check className="w-8 h-8 text-white" />
        </div>
        <div className="text-center space-y-2">
          <h2 className="font-display text-2xl font-bold text-[var(--color-on-surface)]">
            Restaurant erstellt!
          </h2>
          <p className="text-[var(--color-on-surface-variant)] text-sm max-w-sm">
            <strong>{form.name}</strong> ist angelegt und in der Einrichtung. Online buchbar wird es über die
            ersten Schritte im Restaurant.{" "}
            {ownerResult?.emailSent ? (
              <>
                Eine Einladungs-E-Mail wurde an <strong>{form.ownerEmail}</strong> gesendet.
              </>
            ) : ownerResult?.created ? (
              <>
                Das Konto für <strong>{form.ownerEmail}</strong> ist angelegt, die Einladungs-E-Mail konnte
                aber nicht gesendet werden. Senden Sie die Einladung unter „Nutzer“ erneut.
              </>
            ) : ownerResult ? (
              <>
                <strong>{form.ownerEmail}</strong> hat bereits ein Konto und ist jetzt als Inhaberin bzw.
                Inhaber zugeordnet. Es wurde keine E-Mail gesendet.
              </>
            ) : null}
          </p>
          <p className="text-xs text-[var(--color-outline)] mt-1">
            {form.slug}.platzeo.de
          </p>
        </div>
        <div className="flex gap-3">
          <Button variant="secondary" onClick={() => router.push("/platform/restaurants")}>
            Zurück zur Übersicht
          </Button>
          {createdId && (
            <Button variant="secondary" onClick={() => router.push(`/platform/restaurants/${createdId}`)}>
              Restaurant öffnen
            </Button>
          )}
          <Button onClick={() => { setSubmitted(false); setCreatedId(null); setStep("profile"); setForm(f => ({ ...f, name: "", slug: "" })); }}>
            Weiteres erstellen
          </Button>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 flex flex-col">
      <header className="flex items-center gap-4 px-4 md:px-8 py-4 sm:py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
        <Link
          href="/platform/restaurants"
          aria-label="Zurück zur Restaurantliste"
          className="w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 shrink-0 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors"
        >
          <ChevronLeft className="w-4 h-4" />
        </Link>
        <div>
          <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)]">
            Neues Restaurant erstellen
          </h1>
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
            Schritt {currentIndex + 1} von {STEPS.length}
          </p>
        </div>
      </header>

      <div className="flex flex-col md:flex-row flex-1 min-h-0">
        <div className="md:w-56 flex-shrink-0 bg-[var(--color-surface-container-low)] border-b md:border-b-0 md:border-r border-[var(--color-surface-container)] py-3 md:py-8 px-4">
          <div className="flex md:flex-col gap-1 overflow-x-auto md:overflow-x-visible">
            {STEPS.map(({ id, label }, i) => {
              const isActive  = step === id;
              const isDone    = STEPS.findIndex((s) => s.id === step) > i;
              return (
                <div
                  key={id}
                  className={cn(
                    "flex items-center gap-3 px-3 py-2.5 rounded-md text-sm",
                    isActive && "bg-[var(--color-surface-container-lowest)] text-[var(--color-primary)] font-medium",
                    !isActive && isDone && "text-[var(--color-on-surface-variant)]",
                    !isActive && !isDone && "text-[var(--color-outline)]"
                  )}
                >
                  <div className={cn(
                    "w-6 h-6 rounded-full flex items-center justify-center flex-shrink-0 text-xs font-bold",
                    isActive && "gradient-primary text-white",
                    !isActive && isDone && "bg-[var(--color-primary)]/10 text-[var(--color-primary)]",
                    !isActive && !isDone && "bg-[var(--color-surface-container-high)] text-[var(--color-outline)]"
                  )}>
                    {isDone ? <Check className="w-3 h-3" /> : i + 1}
                  </div>
                  <span className="hidden md:inline">{label}</span>
                </div>
              );
            })}
          </div>
        </div>

        <main className="flex-1 overflow-y-auto px-4 sm:px-10 py-6 sm:py-8">
          <div className="max-w-lg space-y-6">

            {step === "profile" && (
              <>
                <div>
                  <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-1">Restaurantprofil</h2>
                  <p className="text-sm text-[var(--color-on-surface-variant)]">Grundlegende Informationen zum Restaurant.</p>
                </div>
                <fieldset className="space-y-5">
                  <legend className="text-sm font-medium text-[var(--color-on-surface)] mb-3">Restaurant</legend>
                  <Input label="Name des Restaurants *" value={form.name} onChange={(e) => set("name", e.target.value)} onBlur={() => validateField("name")} placeholder="z. B. Bella Italia Mitte" error={errors.name} />
                  <div>
                    <Input label="Web-Adresse *" value={form.slug} onChange={(e) => set("slug", e.target.value)} onBlur={() => validateField("slug")} placeholder="bella-italia-mitte" error={errors.slug} />
                    {form.slug && <p className="text-xs text-[var(--color-outline)] mt-1.5">→ {form.slug}.platzeo.de</p>}
                  </div>
                  <div className="grid grid-cols-2 gap-4">
                    <Input label="Stadt *" value={form.city} onChange={(e) => set("city", e.target.value)} onBlur={() => validateField("city")} placeholder="Berlin" error={errors.city} />
                    <Select label="Land *" value={form.country} onChange={(e) => set("country", e.target.value)} options={COUNTRIES} />
                  </div>
                  <Input label="Adresse" value={form.address} onChange={(e) => set("address", e.target.value)} placeholder="Unter den Linden 42, 10117 Berlin" />
                  <div className="grid grid-cols-2 gap-4">
                    <Input label="Telefon" value={form.phone} onChange={(e) => set("phone", e.target.value)} placeholder="+49 30 ..." type="tel" />
                    <Input label="Kontakt-E-Mail" value={form.email} onChange={(e) => set("email", e.target.value)} onBlur={() => validateField("email")} placeholder="info@..." type="email" error={errors.email} />
                  </div>
                </fieldset>
                <fieldset className="space-y-5 pt-2">
                  <legend className="text-sm font-medium text-[var(--color-on-surface)] mb-3">Inhaber / Hauptnutzer</legend>
                  <div className="grid grid-cols-2 gap-4">
                    <Input label="Vorname *" value={form.ownerFirstName} onChange={(e) => set("ownerFirstName", e.target.value)} onBlur={() => validateField("ownerFirstName")} placeholder="Maria" error={errors.ownerFirstName} />
                    <Input label="Nachname *" value={form.ownerLastName} onChange={(e) => set("ownerLastName", e.target.value)} onBlur={() => validateField("ownerLastName")} placeholder="Müller" error={errors.ownerLastName} />
                  </div>
                  <Input label="E-Mail (Einladung wird gesendet) *" value={form.ownerEmail} onChange={(e) => set("ownerEmail", e.target.value)} onBlur={() => validateField("ownerEmail")} placeholder="maria@..." type="email" error={errors.ownerEmail} />
                </fieldset>
                <Button className="w-full mt-2" size="lg" disabled={!form.name || !form.slug || !form.city || !form.ownerEmail} onClick={() => { if (validateProfileStep()) next(); }}>
                  Weiter zur Konfiguration
                </Button>
              </>
            )}

            {step === "config" && (
              <>
                <div>
                  <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-1">Konfiguration</h2>
                  <p className="text-sm text-[var(--color-on-surface-variant)]">Organisation, Tarif und Buchungseinstellungen.</p>
                </div>
                <fieldset className="space-y-5">
                  <legend className="text-sm font-medium text-[var(--color-on-surface)] mb-3">Organisation und Tarif</legend>
                  {/* The plan belongs to the organisation. It is only chosen
                      here when a new organisation is created with the restaurant. */}
                  {form.orgId ? (
                    <p className="text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                      Tarif:{" "}
                      <span className="text-[var(--color-on-surface)]">
                        {PLANS.find((p) => p.value === orgs.find((o) => o.id === form.orgId)?.plan)?.label ?? "wie die Organisation"}
                      </span>
                      . Das Restaurant übernimmt den Tarif der gewählten Organisation.
                    </p>
                  ) : (
                    <Select label="Tarif der neuen Organisation *" value={form.plan} onChange={(e) => set("plan", e.target.value)} options={PLANS} />
                  )}
                  <Select
                    label="Organisation"
                    value={form.orgId}
                    onChange={(e) => set("orgId", e.target.value)}
                    options={[
                      { value: "", label: "Neue Organisation für dieses Restaurant" },
                      ...orgs.map((o) => ({ value: o.id, label: o.name })),
                    ]}
                  />
                </fieldset>
                <fieldset className="space-y-5 pt-2">
                  <legend className="text-sm font-medium text-[var(--color-on-surface)] mb-3">Buchungseinstellungen</legend>
                  <Select
                    label="Bestätigungsmodus"
                    value={form.confirmationMode}
                    onChange={(e) => set("confirmationMode", e.target.value)}
                    options={[
                      { value: "instant",  label: "Sofortbestätigung" },
                      { value: "request",  label: "Manuelle Freigabe" },
                    ]}
                  />
                  <div className="grid grid-cols-2 gap-4">
                    <Select
                      label="Zeitslot-Intervall"
                      value={form.slotInterval}
                      onChange={(e) => set("slotInterval", e.target.value)}
                      options={[
                        { value: "15", label: "15 Minuten" },
                        { value: "30", label: "30 Minuten" },
                        { value: "60", label: "60 Minuten" },
                      ]}
                    />
                    <Input label="Aufenthaltsdauer (Min.)" type="number" value={form.defaultTurnover} onChange={(e) => set("defaultTurnover", e.target.value)} />
                  </div>
                  <Input label="Max. Personenanzahl (Online)" type="number" value={form.maxPartySize} onChange={(e) => set("maxPartySize", e.target.value)} />
                </fieldset>
                <div className="flex gap-3 pt-2">
                  <Button variant="secondary" onClick={back} className="flex-1">Zurück</Button>
                  <Button className="flex-1" size="lg" onClick={next}>Zur Überprüfung</Button>
                </div>
              </>
            )}

            {step === "review" && (
              <>
                <div>
                  <h2 className="font-display text-lg font-semibold text-[var(--color-on-surface)] mb-1">Alles korrekt?</h2>
                  <p className="text-sm text-[var(--color-on-surface-variant)]">Bitte prüfen Sie die Angaben vor der Erstellung.</p>
                </div>
                <div className="bg-[var(--color-surface-container-low)] rounded-lg px-5 py-2">
                  <p className="text-sm font-medium text-[var(--color-on-surface)] py-3">Restaurant</p>
                  <ReviewRow label="Name"       value={form.name} />
                  <ReviewRow label="Web-Adresse" value={`${form.slug}.platzeo.de`} />
                  <ReviewRow label="Ort"        value={`${form.city}, ${COUNTRIES.find((c) => c.value === form.country)?.label ?? form.country}`} />
                  <ReviewRow label="Adresse"    value={form.address} />
                  <ReviewRow label="Telefon"    value={form.phone} />
                  <ReviewRow label="E-Mail"     value={form.email} />
                </div>
                <div className="bg-[var(--color-surface-container-low)] rounded-lg px-5 py-2">
                  <p className="text-sm font-medium text-[var(--color-on-surface)] py-3">Inhaber</p>
                  <ReviewRow label="Name"  value={`${form.ownerFirstName} ${form.ownerLastName}`} />
                  <ReviewRow label="E-Mail" value={form.ownerEmail} />
                </div>
                <div className="bg-[var(--color-surface-container-low)] rounded-lg px-5 py-2">
                  <p className="text-sm font-medium text-[var(--color-on-surface)] py-3">Einstellungen</p>
                  <ReviewRow
                    label="Tarif"
                    value={
                      form.orgId
                        ? `${PLANS.find((p) => p.value === orgs.find((o) => o.id === form.orgId)?.plan)?.label ?? "wie die Organisation"} (Organisation)`
                        : (PLANS.find((p) => p.value === form.plan)?.label ?? form.plan)
                    }
                  />
                  <ReviewRow label="Organisation"  value={orgs.find((o) => o.id === form.orgId)?.name ?? `neu, benannt nach dem Restaurant; ${form.ownerFirstName} ${form.ownerLastName} wird ihr Inhaber`} />
                  <ReviewRow label="Bestätigung"   value={form.confirmationMode === "instant" ? "Sofortbestätigung" : "Manuelle Freigabe"} />
                  <ReviewRow label="Zeitslots"     value={`${form.slotInterval} Minuten`} />
                  <ReviewRow label="Aufenthaltsdauer" value={`${form.defaultTurnover} Minuten`} />
                  <ReviewRow label="Max. Gäste"    value={`${form.maxPartySize} Personen`} />
                </div>
                <p className="text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                  Eine Einladung geht an <strong className="text-[var(--color-on-surface)]">{form.ownerEmail}</strong>. Das Restaurant beginnt in der
                  Einrichtung: Gäste können online buchen, sobald Öffnungszeiten und ein Tisch angelegt sind und
                  die Inhaberin oder der Inhaber die Buchungsseite einschaltet.
                </p>
                {submitError && (
                  <p className="text-sm text-[var(--color-error)]">{submitError}</p>
                )}
                <div className="flex gap-3 pt-2">
                  <Button variant="secondary" onClick={back} className="flex-1">Zurück</Button>
                  <Button className="flex-1" size="lg" onClick={handleCreate}>
                    <Armchair className="w-4 h-4" />
                    Restaurant erstellen
                  </Button>
                </div>
              </>
            )}
          </div>
        </main>
      </div>
    </div>
  );
}
