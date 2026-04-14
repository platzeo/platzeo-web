"use client";

import { useState, useEffect, useCallback } from "react";
import {
  Gift,
  Settings as SettingsIcon,
  Users,
  UserPlus,
  Scan,
  Loader2,
  Check,
  Download,
  ChevronDown,
  Star,
  Calendar,
  Mail,
  Palette,
  Wallet,
  Clock,
  UserCheck,
  Award,
  Zap,
  Tags,
  Plus,
  Trash2,
  Ticket,
} from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

// ─── Types ─────────────────────────────────────────────────────────

interface Program {
  id: string;
  slug: string;
  active: boolean;
  mode: "stamp" | "points";
  stampsRequired: number;
  pointsPerVisit: number;
  rewardTitle: string;
  rewardDescription: string | null;
  terms: string | null;
  expiryMonths: number | null;
  primaryColor: string | null;
  logoUrl: string | null;
  heroUrl: string | null;
  cardSequence: number;

  // Earning
  earnMode: "manual" | "auto_on_reservation" | "auto_on_completed";
  earnCooldownMinutes: number;
  minSpendCents: number;
  pointsPerEuro: string | null;
  maxEarnPerDay: number;
  welcomeBonus: number;
  birthdayBonus: number;

  // Redemption
  rewardAutoRedeem: boolean;
  rewardResetsProgress: boolean;
  rewardPointsCost: number;

  // Signup
  signupPublic: boolean;
  signupRequirePhone: boolean;
  signupRequireBirthday: boolean;
  signupConsentText: string | null;
  signupWelcomeMessage: string | null;

  // Lifecycle
  inactivityMonths: number | null;
  remindBeforeExpiryDays: number;
  notifyOnReward: boolean;
  notifyOnEarn: boolean;

  // Card / Wallet
  cardHeroMessage: string | null;
  passTextColor: string | null;
  passBackPhone: boolean;
  passBackWebsite: boolean;
  passBackInstagram: boolean;
  passExtraInfo: string | null;

  // Custom unit naming
  unitNameSingular: string | null;
  unitNamePlural: string | null;
}

interface Reward {
  id: string;
  title: string;
  description: string | null;
  kind: "threshold" | "points_cost" | "coupon";
  cost: number;
  couponCode: string | null;
  couponType: "percent" | "fixed_cents" | "free_item" | "custom" | null;
  couponValue: number;
  maxRedemptions: number | null;
  maxPerCard: number;
  validFrom: string | null;
  validUntil: string | null;
  active: boolean;
  sortOrder: number;
  imageUrl: string | null;
}

interface CardRow {
  id: string;
  cardNumber: string;
  stampCount: number;
  pointsBalance: number;
  status: "active" | "blocked" | "expired";
  issuedAt: string;
  firstName: string;
  lastName: string;
  email: string;
  hasAccount: boolean;
}

const TABS = [
  { id: "program",  label: "Programm",  icon: SettingsIcon },
  { id: "cards",    label: "Karten",    icon: Users },
  { id: "issue",    label: "Ausgeben",  icon: UserPlus },
  { id: "scan",     label: "Einlösen",  icon: Scan },
] as const;

type Tab = (typeof TABS)[number]["id"];

// ─── Page ─────────────────────────────────────────────────────────

export default function LoyaltyPage() {
  const [activeTab, setActiveTab] = useState<Tab>("program");
  const [program, setProgram] = useState<Program | null>(null);
  const [cards, setCards] = useState<CardRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [savedFlash, setSavedFlash] = useState(false);

  const loadProgram = useCallback(async () => {
    const res = await fetch("/api/admin/loyalty/program");
    if (res.ok) setProgram(await res.json());
  }, []);

  const loadCards = useCallback(async () => {
    const res = await fetch("/api/admin/loyalty/cards");
    if (res.ok) setCards(await res.json());
  }, []);

  useEffect(() => {
    (async () => {
      await loadProgram();
      await loadCards();
      setLoading(false);
    })();
  }, [loadProgram, loadCards]);

  async function saveProgram(patch: Partial<Program>) {
    if (!program) return;
    setSaving(true);
    const res = await fetch("/api/admin/loyalty/program", {
      method: "PUT",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      setProgram(await res.json());
      setSavedFlash(true);
      setTimeout(() => setSavedFlash(false), 1500);
    }
    setSaving(false);
  }

  if (loading) {
    return (
      <>
        <AdminHeader title="Treueprogramm" />
        <div className="flex-1 flex items-center justify-center">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-on-surface-variant)]" />
        </div>
      </>
    );
  }

  return (
    <>
      <AdminHeader title="Treueprogramm" subtitle={program ? `Kennung: ${program.slug}` : undefined} />

      <div className="px-4 sm:px-8 py-4 sm:py-6 flex-1 flex flex-col gap-4 sm:gap-6 max-w-5xl w-full">
        {program && (
          <div className="bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl p-4 sm:p-5 flex items-center gap-4">
            <Gift className="w-8 h-8 text-[var(--color-primary)] shrink-0" />
            <div className="flex-1 min-w-0">
              <div className="font-semibold">Treueprogramm {program.active ? "aktiv" : "inaktiv"}</div>
              <div className="text-sm text-[var(--color-on-surface-variant)]">
                {program.active
                  ? "Gäste können Karten anfordern und Wallet-Passes laden."
                  : "Aktiviere das Programm, um Karten auszugeben."}
              </div>
            </div>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={program.active}
                onChange={(e) => saveProgram({ active: e.target.checked })}
                className="w-5 h-5 accent-[var(--color-primary)]"
              />
              <span className="text-sm">{program.active ? "Aktiv" : "Aus"}</span>
            </label>
          </div>
        )}

        <div className="flex gap-1 border-b border-[var(--color-surface-container)] overflow-x-auto">
          {TABS.map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                onClick={() => setActiveTab(t.id)}
                className={cn(
                  "flex items-center gap-2 px-4 py-2.5 text-sm font-medium border-b-2 transition-colors whitespace-nowrap",
                  activeTab === t.id
                    ? "border-[var(--color-primary)] text-[var(--color-primary)]"
                    : "border-transparent text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]"
                )}
              >
                <Icon className="w-4 h-4" />
                {t.label}
              </button>
            );
          })}
        </div>

        {activeTab === "program" && program && (
          <ProgramTab key={program.id} program={program} onSave={saveProgram} saving={saving} savedFlash={savedFlash} />
        )}
        {activeTab === "cards" && <CardsTab cards={cards} onReload={loadCards} />}
        {activeTab === "issue" && program?.active && (
          <IssueTab onIssued={() => { loadCards(); setActiveTab("cards"); }} />
        )}
        {activeTab === "issue" && !program?.active && (
          <div className="text-sm text-[var(--color-on-surface-variant)]">
            Aktiviere das Programm, um Karten auszugeben.
          </div>
        )}
        {activeTab === "scan" && (
          <div className="text-sm text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl p-6">
            Der Scanner wird in einem kommenden Update freigeschaltet. Bis dahin
            kannst du Karten ausgeben und physisch verteilen.
          </div>
        )}
      </div>
    </>
  );
}

// ─── Shared form primitives ────────────────────────────────────────

function Section({
  icon: Icon,
  title,
  description,
  defaultOpen = true,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description?: string;
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-3 px-5 py-4 hover:bg-[var(--color-surface-container-low)] transition-colors text-left"
      >
        <Icon className="w-5 h-5 text-[var(--color-primary)] shrink-0" />
        <div className="flex-1 min-w-0">
          <div className="font-semibold">{title}</div>
          {description && <div className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">{description}</div>}
        </div>
        <ChevronDown className={cn("w-4 h-4 text-[var(--color-on-surface-variant)] transition-transform", open && "rotate-180")} />
      </button>
      {open && <div className="px-5 pb-5 pt-1 space-y-4 border-t border-[var(--color-surface-container)]">{children}</div>}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-sm font-medium mb-1">{label}</label>
      {children}
      {hint && <div className="text-xs text-[var(--color-on-surface-variant)] mt-1">{hint}</div>}
    </div>
  );
}

function Toggle({
  label,
  description,
  checked,
  onChange,
}: {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <label className="flex items-start gap-3 cursor-pointer py-1">
      <input
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-1 w-4 h-4 accent-[var(--color-primary)]"
      />
      <div className="flex-1 min-w-0">
        <div className="text-sm font-medium">{label}</div>
        {description && <div className="text-xs text-[var(--color-on-surface-variant)]">{description}</div>}
      </div>
    </label>
  );
}

// ─── Program tab ───────────────────────────────────────────────────

function ProgramTab({
  program,
  onSave,
  saving,
  savedFlash,
}: {
  program: Program;
  onSave: (patch: Partial<Program>) => void;
  saving: boolean;
  savedFlash: boolean;
}) {
  const [p, setP] = useState(program);

  function set<K extends keyof Program>(key: K, value: Program[K]) {
    setP((prev) => ({ ...prev, [key]: value }));
  }

  function save() {
    const {
      id: _id, slug: _slug, active: _active, cardSequence: _seq,
      ...patch
    } = p;
    void _id; void _slug; void _active; void _seq;
    onSave(patch);
  }

  const unchanged = JSON.stringify(p) === JSON.stringify(program);

  return (
    <div className="space-y-4">
      {/* ─── Belohnungsart ─────────────────────────────────────── */}
      <Section icon={Star} title="Belohnungsart" description="Wie Gäste Fortschritt sammeln.">
        <div className="flex flex-col sm:flex-row gap-3">
          <label className={cn(
            "flex-1 border rounded-lg p-4 cursor-pointer",
            p.mode === "stamp" ? "border-[var(--color-primary)] bg-[var(--color-primary)]/5" : "border-[var(--color-surface-container)]"
          )}>
            <input type="radio" checked={p.mode === "stamp"} onChange={() => set("mode", "stamp")} className="sr-only" />
            <div className="font-medium">Stempelkarte</div>
            <div className="text-sm text-[var(--color-on-surface-variant)]">Nach N Besuchen gibt&apos;s die Belohnung.</div>
          </label>
          <label className={cn(
            "flex-1 border rounded-lg p-4 cursor-pointer",
            p.mode === "points" ? "border-[var(--color-primary)] bg-[var(--color-primary)]/5" : "border-[var(--color-surface-container)]"
          )}>
            <input type="radio" checked={p.mode === "points"} onChange={() => set("mode", "points")} className="sr-only" />
            <div className="font-medium">Punkte</div>
            <div className="text-sm text-[var(--color-on-surface-variant)]">Pro Besuch oder pro Euro werden Punkte gutgeschrieben.</div>
          </label>
        </div>

        {p.mode === "stamp" ? (
          <Field label="Stempel bis zur Belohnung" hint="Typisch: 10.">
            <Input type="number" min={1} max={100} value={p.stampsRequired}
              onChange={(e) => set("stampsRequired", parseInt(e.target.value || "10"))} />
          </Field>
        ) : (
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Punkte pro Besuch">
              <Input type="number" min={0} max={10000} value={p.pointsPerVisit}
                onChange={(e) => set("pointsPerVisit", parseInt(e.target.value || "1"))} />
            </Field>
            <Field label="Punkte pro Euro Umsatz" hint="Optional - leer, wenn rein besuchsbasiert.">
              <Input
                inputMode="decimal"
                placeholder="z. B. 1.00"
                value={p.pointsPerEuro ?? ""}
                onChange={(e) => set("pointsPerEuro", e.target.value.trim() || null)}
              />
            </Field>
            <Field label="Mindest-Umsatz (Euro)" hint="Unter diesem Betrag werden keine Punkte vergeben.">
              <Input type="number" min={0} step="0.01"
                value={(p.minSpendCents / 100).toFixed(2)}
                onChange={(e) => set("minSpendCents", Math.round((parseFloat(e.target.value) || 0) * 100))} />
            </Field>
            <Field label="Punkte-Kosten Belohnung" hint="Wenn Gast die Belohnung einlöst, werden so viele Punkte abgezogen.">
              <Input type="number" min={0} max={1000000} value={p.rewardPointsCost}
                onChange={(e) => set("rewardPointsCost", parseInt(e.target.value || "0"))} />
            </Field>
          </div>
        )}
      </Section>

      {/* ─── Währung / Benennung ──────────────────────────────── */}
      <Section icon={Tags} title="Benennung" description="Wie heißen die Einheiten, die Gäste sammeln?" defaultOpen={false}>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Einzahl" hint={`Leer = &quot;${p.mode === "stamp" ? "Stempel" : "Punkt"}&quot;`}>
            <Input
              maxLength={40}
              placeholder={p.mode === "stamp" ? "Stempel" : "Punkt"}
              value={p.unitNameSingular ?? ""}
              onChange={(e) => set("unitNameSingular", e.target.value || null)}
            />
          </Field>
          <Field label="Mehrzahl" hint={`Leer = &quot;${p.mode === "stamp" ? "Stempel" : "Punkte"}&quot;`}>
            <Input
              maxLength={40}
              placeholder={p.mode === "stamp" ? "Stempel" : "Punkte"}
              value={p.unitNamePlural ?? ""}
              onChange={(e) => set("unitNamePlural", e.target.value || null)}
            />
          </Field>
        </div>
        <div className="text-xs text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container-low)] rounded-md px-3 py-2">
          Beispiele: <span className="font-medium">Sterne</span>, <span className="font-medium">Kronen</span>, <span className="font-medium">Münzen</span>, <span className="font-medium">Herzen</span>, <span className="font-medium">Kaffee-Striche</span> …
        </div>
      </Section>

      {/* ─── Bonus & Verdienen ─────────────────────────────────── */}
      <Section icon={Zap} title="Bonus & Verdienen" description="Wann und wie oft Fortschritt entsteht." defaultOpen={false}>
        <Field label="Art der Gutschrift">
          <select
            className="w-full border border-[var(--color-surface-container)] rounded-md px-3 py-2 text-sm bg-[var(--color-surface-container-lowest)]"
            value={p.earnMode}
            onChange={(e) => set("earnMode", e.target.value as Program["earnMode"])}
          >
            <option value="manual">Manuell - Personal scannt / stempelt</option>
            <option value="auto_on_reservation">Automatisch bei bestätigter Reservierung</option>
            <option value="auto_on_completed">Automatisch bei Status &quot;Erschienen&quot;</option>
          </select>
        </Field>

        <div className="grid sm:grid-cols-3 gap-3">
          <Field label="Cooldown (Minuten)" hint="Min. Abstand zwischen zwei Gutschriften auf derselben Karte.">
            <Input type="number" min={0} max={1440} value={p.earnCooldownMinutes}
              onChange={(e) => set("earnCooldownMinutes", parseInt(e.target.value || "0"))} />
          </Field>
          <Field label="Max. pro Tag" hint="Wie oft eine Karte pro Kalendertag gutgeschrieben werden kann.">
            <Input type="number" min={1} max={50} value={p.maxEarnPerDay}
              onChange={(e) => set("maxEarnPerDay", parseInt(e.target.value || "1"))} />
          </Field>
          <Field label="Willkommensbonus" hint={`${p.mode === "stamp" ? "Stempel" : "Punkte"} bei Ausstellung.`}>
            <Input type="number" min={0} max={1000} value={p.welcomeBonus}
              onChange={(e) => set("welcomeBonus", parseInt(e.target.value || "0"))} />
          </Field>
        </div>

        <Field label="Geburtstagsbonus" hint="Nur wirksam, wenn Geburtstag beim Signup erfasst wird (siehe Anmeldung).">
          <Input type="number" min={0} max={1000} value={p.birthdayBonus}
            onChange={(e) => set("birthdayBonus", parseInt(e.target.value || "0"))} />
        </Field>
      </Section>

      {/* ─── Belohnung ─────────────────────────────────────────── */}
      <Section icon={Award} title="Belohnung" description="Was der Gast bekommt und wie er einlöst.">
        <Field label="Titel">
          <Input value={p.rewardTitle} onChange={(e) => set("rewardTitle", e.target.value)}
            placeholder="z. B. 1 Hauptgericht gratis" />
        </Field>
        <Field label="Beschreibung">
          <textarea
            className="w-full border border-[var(--color-surface-container)] rounded-md px-3 py-2 text-sm bg-[var(--color-surface-container-lowest)]"
            rows={3}
            value={p.rewardDescription ?? ""}
            onChange={(e) => set("rewardDescription", e.target.value || null)}
          />
        </Field>
        <Field label="AGB / Feindruck">
          <textarea
            className="w-full border border-[var(--color-surface-container)] rounded-md px-3 py-2 text-sm bg-[var(--color-surface-container-lowest)]"
            rows={2}
            value={p.terms ?? ""}
            onChange={(e) => set("terms", e.target.value || null)}
          />
        </Field>

        <div className="pt-2 border-t border-[var(--color-surface-container)] space-y-2">
          <Toggle
            label="Automatisch als eingelöst markieren"
            description="Sobald das Ziel erreicht ist, gilt die Belohnung als vergeben. Aus = Personal muss bestätigen."
            checked={p.rewardAutoRedeem}
            onChange={(v) => set("rewardAutoRedeem", v)}
          />
          <Toggle
            label={p.mode === "stamp" ? "Stempel nach Einlösung zurücksetzen" : "Punkte nach Einlösung abziehen"}
            description={p.mode === "stamp"
              ? "Aus = Stempel bleiben bestehen (mehrere Belohnungen pro Runde)."
              : "Aus = Punkte bleiben bestehen; nur für Tracking."}
            checked={p.rewardResetsProgress}
            onChange={(v) => set("rewardResetsProgress", v)}
          />
        </div>
      </Section>

      {/* ─── Weitere Belohnungen ──────────────────────────────── */}
      <RewardsSection mode={p.mode} unitPlural={p.unitNamePlural || (p.mode === "stamp" ? "Stempel" : "Punkte")} />

      {/* ─── Anmeldung ─────────────────────────────────────────── */}
      <Section icon={UserCheck} title="Anmeldung" description="Wie Gäste an eine Karte kommen." defaultOpen={false}>
        <Toggle
          label="Öffentliche Anmeldeseite aktiv"
          description="Aus = nur Personal kann Karten ausgeben."
          checked={p.signupPublic}
          onChange={(v) => set("signupPublic", v)}
        />
        <Toggle
          label="Telefonnummer im Formular erforderlich"
          checked={p.signupRequirePhone}
          onChange={(v) => set("signupRequirePhone", v)}
        />
        <Toggle
          label="Geburtstag im Formular erforderlich"
          description="Voraussetzung für den Geburtstagsbonus."
          checked={p.signupRequireBirthday}
          onChange={(v) => set("signupRequireBirthday", v)}
        />
        <Field label="Eigener Einwilligungs-Text" hint="Überschreibt den Standard-Datenschutz-Hinweis.">
          <textarea
            className="w-full border border-[var(--color-surface-container)] rounded-md px-3 py-2 text-sm bg-[var(--color-surface-container-lowest)]"
            rows={2}
            value={p.signupConsentText ?? ""}
            placeholder="Leer lassen für Standard-Text"
            onChange={(e) => set("signupConsentText", e.target.value || null)}
          />
        </Field>
        <Field label="Willkommensnachricht im Bestätigungs-Mail" hint="Wird oben in der E-Mail zur Kartenausgabe eingefügt.">
          <textarea
            className="w-full border border-[var(--color-surface-container)] rounded-md px-3 py-2 text-sm bg-[var(--color-surface-container-lowest)]"
            rows={2}
            value={p.signupWelcomeMessage ?? ""}
            placeholder="z. B. Willkommen in unserem Treueclub!"
            onChange={(e) => set("signupWelcomeMessage", e.target.value || null)}
          />
        </Field>
      </Section>

      {/* ─── Ablauf & Erinnerungen ────────────────────────────── */}
      <Section icon={Clock} title="Ablauf & Erinnerungen" description="Karten ablaufen lassen und Gäste vorwarnen." defaultOpen={false}>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Gültigkeit (Monate)" hint="Leer = nie ablaufen.">
            <Input type="number" min={0} max={240}
              value={p.expiryMonths ?? ""}
              placeholder="unbegrenzt"
              onChange={(e) => set("expiryMonths", e.target.value ? parseInt(e.target.value) : null)} />
          </Field>
          <Field label="Inaktivitäts-Ablauf (Monate)" hint="Karten, die so lange nicht genutzt wurden, laufen automatisch ab.">
            <Input type="number" min={0} max={240}
              value={p.inactivityMonths ?? ""}
              placeholder="aus"
              onChange={(e) => set("inactivityMonths", e.target.value ? parseInt(e.target.value) : null)} />
          </Field>
          <Field label="Erinnerung vor Ablauf (Tage)" hint="0 = keine Erinnerung.">
            <Input type="number" min={0} max={365} value={p.remindBeforeExpiryDays}
              onChange={(e) => set("remindBeforeExpiryDays", parseInt(e.target.value || "0"))} />
          </Field>
        </div>
      </Section>

      {/* ─── Benachrichtigungen ───────────────────────────────── */}
      <Section icon={Mail} title="Benachrichtigungen" description="Welche E-Mails Gäste bekommen." defaultOpen={false}>
        <Toggle
          label="E-Mail bei freigeschalteter Belohnung"
          description="&quot;Deine Belohnung wartet!&quot; - sobald das Ziel erreicht ist."
          checked={p.notifyOnReward}
          onChange={(v) => set("notifyOnReward", v)}
        />
        <Toggle
          label="E-Mail bei jeder Gutschrift"
          description="Standardmäßig aus - kann nerven."
          checked={p.notifyOnEarn}
          onChange={(v) => set("notifyOnEarn", v)}
        />
      </Section>

      {/* ─── Erscheinungsbild ─────────────────────────────────── */}
      <Section icon={Palette} title="Erscheinungsbild" description="Farben, Bilder und Text auf der Karte." defaultOpen={false}>
        <div className="grid sm:grid-cols-2 gap-3">
          <Field label="Primärfarbe" hint="Leer = Restaurant-Farbe übernehmen.">
            <div className="flex items-center gap-2">
              <input type="color"
                value={p.primaryColor ?? "#14422b"}
                onChange={(e) => set("primaryColor", e.target.value)}
                className="w-10 h-10 rounded-md cursor-pointer border-none" />
              <Input value={p.primaryColor ?? ""} placeholder="#14422b"
                onChange={(e) => set("primaryColor", e.target.value || null)} />
            </div>
          </Field>
          <Field label="Textfarbe auf Wallet-Pass" hint="Wird für die Label-Farbe im Apple Pass verwendet.">
            <div className="flex items-center gap-2">
              <input type="color"
                value={p.passTextColor ?? "#ffffff"}
                onChange={(e) => set("passTextColor", e.target.value)}
                className="w-10 h-10 rounded-md cursor-pointer border-none" />
              <Input value={p.passTextColor ?? ""} placeholder="#ffffff"
                onChange={(e) => set("passTextColor", e.target.value || null)} />
            </div>
          </Field>
        </div>
        <Field label="Logo-URL" hint="Quadratisch, mind. 512×512. Leer = Restaurant-Logo.">
          <Input value={p.logoUrl ?? ""} onChange={(e) => set("logoUrl", e.target.value || null)} />
        </Field>
        <Field label="Hero-Bild-URL" hint="Für die Landing-Page. 1600×800 empfohlen.">
          <Input value={p.heroUrl ?? ""} onChange={(e) => set("heroUrl", e.target.value || null)} />
        </Field>
        <Field label="Kartenkopf-Text" hint={`Max. 120 Zeichen. Erscheint unter &quot;${p.rewardTitle || "Belohnung"}&quot; auf der Karte.`}>
          <Input maxLength={120} value={p.cardHeroMessage ?? ""}
            placeholder="z. B. Vielen Dank für deine Treue."
            onChange={(e) => set("cardHeroMessage", e.target.value || null)} />
        </Field>
      </Section>

      {/* ─── Wallet-Pass Details ─────────────────────────────── */}
      <Section icon={Wallet} title="Wallet-Pass Rückseite" description="Welche Infos auf der Rückseite des Apple/Google-Passes zu sehen sind." defaultOpen={false}>
        <Toggle label="Telefonnummer des Restaurants anzeigen" checked={p.passBackPhone} onChange={(v) => set("passBackPhone", v)} />
        <Toggle label="Website anzeigen" checked={p.passBackWebsite} onChange={(v) => set("passBackWebsite", v)} />
        <Toggle label="Instagram-Handle anzeigen" checked={p.passBackInstagram} onChange={(v) => set("passBackInstagram", v)} />
        <Field label="Zusätzliche Info (Rückseite)" hint="Frei formulierter Text - z. B. Öffnungszeiten oder Hinweise.">
          <textarea
            className="w-full border border-[var(--color-surface-container)] rounded-md px-3 py-2 text-sm bg-[var(--color-surface-container-lowest)]"
            rows={3}
            maxLength={2000}
            value={p.passExtraInfo ?? ""}
            onChange={(e) => set("passExtraInfo", e.target.value || null)}
          />
        </Field>
      </Section>

      {/* ─── Save bar ──────────────────────────────────────────── */}
      <div className="sticky bottom-0 -mx-4 sm:-mx-8 px-4 sm:px-8 py-3 bg-[var(--color-surface)]/95 backdrop-blur border-t border-[var(--color-surface-container)] flex items-center gap-3 justify-end">
        {!unchanged && <span className="text-xs text-[var(--color-on-surface-variant)]">Ungespeicherte Änderungen</span>}
        {savedFlash && <span className="text-sm text-[var(--color-primary)] flex items-center gap-1"><Check className="w-4 h-4" /> Gespeichert</span>}
        <Button onClick={save} disabled={saving || unchanged}>
          {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
          Speichern
        </Button>
      </div>
    </div>
  );
}

// ─── Cards tab ────────────────────────────────────────────────────

function CardsTab({ cards, onReload }: { cards: CardRow[]; onReload: () => void }) {
  if (cards.length === 0) {
    return (
      <div className="text-sm text-[var(--color-on-surface-variant)] bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl p-6">
        Noch keine Karten ausgegeben. Wechsle auf &quot;Ausgeben&quot;, um die erste Karte zu erstellen.
      </div>
    );
  }

  async function setStatus(id: string, status: CardRow["status"]) {
    await fetch(`/api/admin/loyalty/cards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    onReload();
  }

  return (
    <div className="bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl overflow-hidden">
      <table className="w-full text-sm">
        <thead className="bg-[var(--color-surface-container-low)] text-left">
          <tr>
            <th className="px-4 py-3 font-medium">Karte</th>
            <th className="px-4 py-3 font-medium">Gast</th>
            <th className="px-4 py-3 font-medium">Fortschritt</th>
            <th className="px-4 py-3 font-medium">Status</th>
            <th className="px-4 py-3"></th>
          </tr>
        </thead>
        <tbody>
          {cards.map((c) => (
            <tr key={c.id} className="border-t border-[var(--color-surface-container)]">
              <td className="px-4 py-3 font-mono text-xs">{c.cardNumber}</td>
              <td className="px-4 py-3">
                <div>{c.firstName} {c.lastName}</div>
                <div className="text-xs text-[var(--color-on-surface-variant)]">{c.email}{c.hasAccount && " · 🔗"}</div>
              </td>
              <td className="px-4 py-3">
                {c.stampCount > 0 ? `${c.stampCount} Stempel` : c.pointsBalance > 0 ? `${c.pointsBalance} Punkte` : "-"}
              </td>
              <td className="px-4 py-3">
                <Badge>{c.status}</Badge>
              </td>
              <td className="px-4 py-3 text-right">
                {c.status === "active" ? (
                  <button onClick={() => setStatus(c.id, "blocked")} className="text-xs text-[var(--color-error)] hover:underline">
                    Sperren
                  </button>
                ) : (
                  <button onClick={() => setStatus(c.id, "active")} className="text-xs text-[var(--color-primary)] hover:underline">
                    Freigeben
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Issue tab ────────────────────────────────────────────────────

function IssueTab({ onIssued }: { onIssued: () => void }) {
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [sendEmail, setSendEmail] = useState(true);
  const [consent, setConsent] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [issued, setIssued] = useState<{ cardNumber: string; cardId: string } | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!consent) return;
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/loyalty/cards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ firstName, lastName, email, phone: phone || undefined, sendEmail }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        setError(body.error ?? "Fehler");
      } else {
        const body = await res.json();
        setIssued({ cardNumber: body.cardNumber, cardId: body.cardId });
        setFirstName(""); setLastName(""); setEmail(""); setPhone("");
        onIssued();
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <form onSubmit={submit} className="bg-[var(--color-surface-container-lowest)] border border-[var(--color-surface-container)] rounded-xl p-5 space-y-4 max-w-xl">
      <div className="grid grid-cols-2 gap-3">
        <Field label="Vorname"><Input value={firstName} onChange={(e) => setFirstName(e.target.value)} required /></Field>
        <Field label="Nachname"><Input value={lastName} onChange={(e) => setLastName(e.target.value)} required /></Field>
      </div>
      <Field label="E-Mail"><Input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></Field>
      <Field label="Telefon (optional)"><Input value={phone} onChange={(e) => setPhone(e.target.value)} /></Field>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={sendEmail} onChange={(e) => setSendEmail(e.target.checked)} className="mt-1" />
        <span>E-Mail mit Wallet-Buttons an den Gast senden</span>
      </label>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} className="mt-1" required />
        <span>Der Gast hat dem Erhalt der Treuekarte zugestimmt.</span>
      </label>
      {error && <div className="text-sm text-[var(--color-error)]">{error}</div>}
      <Button type="submit" disabled={submitting || !consent}>
        {submitting ? <Loader2 className="w-4 h-4 animate-spin" /> : null}
        Karte ausgeben
      </Button>
      {issued && (
        <div className="bg-[var(--color-primary)]/10 border border-[var(--color-primary)]/30 rounded-lg p-4 text-sm space-y-2">
          <div className="font-medium">Karte ausgegeben: <span className="font-mono">{issued.cardNumber}</span></div>
          <a href={`/admin/loyalty/cards/${issued.cardId}/print`} target="_blank" className="inline-flex items-center gap-1 text-[var(--color-primary)] hover:underline">
            <Download className="w-4 h-4" /> Druckvorlage öffnen
          </a>
        </div>
      )}
    </form>
  );
}

// Unused icon import guard (keeps lucide imports honest across edits)
void Calendar;

// ─── Rewards section (multiple tiers / coupons) ───────────────────

const NEW_REWARD: Omit<Reward, "id"> = {
  title: "",
  description: null,
  kind: "points_cost",
  cost: 0,
  couponCode: null,
  couponType: null,
  couponValue: 0,
  maxRedemptions: null,
  maxPerCard: 1,
  validFrom: null,
  validUntil: null,
  active: true,
  sortOrder: 0,
  imageUrl: null,
};

function RewardsSection({ mode, unitPlural }: { mode: "stamp" | "points"; unitPlural: string }) {
  const [rewards, setRewards] = useState<Reward[] | null>(null);
  const [creating, setCreating] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);

  const load = useCallback(async () => {
    const res = await fetch("/api/admin/loyalty/rewards");
    if (res.ok) setRewards(await res.json());
  }, []);

  useEffect(() => {
    (async () => { await load(); })();
  }, [load]);

  async function create(body: Omit<Reward, "id">) {
    const res = await fetch("/api/admin/loyalty/rewards", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    if (res.ok) {
      await load();
      setCreating(false);
    }
  }

  async function update(id: string, patch: Partial<Reward>) {
    const res = await fetch(`/api/admin/loyalty/rewards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(patch),
    });
    if (res.ok) {
      await load();
      setEditing(null);
    }
  }

  async function remove(id: string) {
    if (!confirm("Belohnung wirklich löschen?")) return;
    await fetch(`/api/admin/loyalty/rewards/${id}`, { method: "DELETE" });
    load();
  }

  return (
    <Section
      icon={Tags}
      title="Weitere Belohnungen & Gutscheine"
      description="Verschiedene Belohnungsstufen, Coupons und Sonderaktionen."
      defaultOpen={false}
    >
      {rewards === null ? (
        <div className="flex justify-center py-4">
          <Loader2 className="w-4 h-4 animate-spin text-[var(--color-on-surface-variant)]" />
        </div>
      ) : rewards.length === 0 && !creating ? (
        <div className="text-sm text-[var(--color-on-surface-variant)] text-center py-4">
          Noch keine zusätzlichen Belohnungen. Lege Stufen oder Gutscheine an.
        </div>
      ) : (
        <div className="space-y-2">
          {rewards.map((r) =>
            editing === r.id ? (
              <RewardEditor
                key={r.id}
                mode={mode}
                unitPlural={unitPlural}
                initial={r}
                onCancel={() => setEditing(null)}
                onSave={(patch) => update(r.id, patch)}
                onDelete={() => remove(r.id)}
              />
            ) : (
              <RewardRow
                key={r.id}
                reward={r}
                unitPlural={unitPlural}
                onEdit={() => setEditing(r.id)}
              />
            )
          )}
        </div>
      )}

      {creating && (
        <RewardEditor
          mode={mode}
          unitPlural={unitPlural}
          initial={NEW_REWARD}
          onCancel={() => setCreating(false)}
          onSave={(body) => create(body as Omit<Reward, "id">)}
        />
      )}

      {!creating && (
        <Button variant="secondary" onClick={() => setCreating(true)} className="w-full sm:w-auto">
          <Plus className="w-4 h-4 mr-1" /> Belohnung hinzufügen
        </Button>
      )}
    </Section>
  );
}

function rewardKindLabel(kind: Reward["kind"]): string {
  return kind === "threshold" ? "Stufe" : kind === "points_cost" ? "Einkauf" : "Gutschein";
}

function formatCoupon(r: Reward): string | null {
  if (r.kind !== "coupon" || !r.couponType) return null;
  if (r.couponType === "percent") return `${r.couponValue}% Rabatt`;
  if (r.couponType === "fixed_cents") return `${(r.couponValue / 100).toFixed(2)} € Rabatt`;
  if (r.couponType === "free_item") return "Gratis-Artikel";
  return "Sonderaktion";
}

function RewardRow({
  reward,
  unitPlural,
  onEdit,
}: {
  reward: Reward;
  unitPlural: string;
  onEdit: () => void;
}) {
  const icon = reward.kind === "coupon" ? Ticket : reward.kind === "threshold" ? Award : Gift;
  const Icon = icon;
  const coupon = formatCoupon(reward);
  return (
    <button
      type="button"
      onClick={onEdit}
      className={cn(
        "w-full text-left border rounded-lg p-3 flex items-center gap-3 hover:bg-[var(--color-surface-container-low)] transition-colors",
        reward.active ? "border-[var(--color-surface-container)]" : "border-[var(--color-surface-container)] opacity-60"
      )}
    >
      <Icon className="w-5 h-5 text-[var(--color-primary)] shrink-0" />
      <div className="flex-1 min-w-0">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="font-medium truncate">{reward.title || "(ohne Titel)"}</span>
          <Badge>{rewardKindLabel(reward.kind)}</Badge>
          {!reward.active && <Badge>pausiert</Badge>}
          {reward.couponCode && <span className="font-mono text-xs px-1.5 py-0.5 rounded bg-[var(--color-surface-container)]">{reward.couponCode}</span>}
        </div>
        <div className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
          {reward.cost > 0 && <span>{reward.cost} {unitPlural}</span>}
          {coupon && <span>{reward.cost > 0 ? " · " : ""}{coupon}</span>}
          {reward.maxRedemptions && <span> · max. {reward.maxRedemptions} Einlösungen</span>}
        </div>
      </div>
    </button>
  );
}

function RewardEditor({
  mode,
  unitPlural,
  initial,
  onCancel,
  onSave,
  onDelete,
}: {
  mode: "stamp" | "points";
  unitPlural: string;
  initial: Omit<Reward, "id"> | Reward;
  onCancel: () => void;
  onSave: (body: Partial<Reward>) => void;
  onDelete?: () => void;
}) {
  const [r, setR] = useState(initial);
  function set<K extends keyof typeof r>(key: K, value: (typeof r)[K]) {
    setR((prev) => ({ ...prev, [key]: value }));
  }

  const costLabel =
    r.kind === "threshold"
      ? mode === "stamp"
        ? "Stempel-Schwelle"
        : `${unitPlural}-Schwelle`
      : r.kind === "points_cost"
        ? `${unitPlural} kosten`
        : `${unitPlural} kosten (optional)`;

  return (
    <div className="border border-[var(--color-primary)]/40 bg-[var(--color-primary)]/5 rounded-lg p-4 space-y-3">
      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Titel">
          <Input value={r.title} onChange={(e) => set("title", e.target.value)} placeholder="z. B. Großer Kaffee gratis" />
        </Field>
        <Field label="Art">
          <select
            className="w-full border border-[var(--color-surface-container)] rounded-md px-3 py-2 text-sm bg-[var(--color-surface-container-lowest)]"
            value={r.kind}
            onChange={(e) => set("kind", e.target.value as Reward["kind"])}
          >
            <option value="threshold">Stufe — wird bei Schwelle freigeschaltet</option>
            <option value="points_cost">Einkauf — Gast gibt {unitPlural} aus</option>
            <option value="coupon">Gutschein / Coupon</option>
          </select>
        </Field>
      </div>

      <Field label="Beschreibung">
        <textarea
          className="w-full border border-[var(--color-surface-container)] rounded-md px-3 py-2 text-sm bg-[var(--color-surface-container-lowest)]"
          rows={2}
          value={r.description ?? ""}
          onChange={(e) => set("description", e.target.value || null)}
        />
      </Field>

      <div className="grid sm:grid-cols-3 gap-3">
        <Field label={costLabel}>
          <Input type="number" min={0} max={1_000_000} value={r.cost}
            onChange={(e) => set("cost", parseInt(e.target.value || "0"))} />
        </Field>
        <Field label="Max. Einlösungen gesamt" hint="Leer = unbegrenzt">
          <Input type="number" min={1} value={r.maxRedemptions ?? ""}
            placeholder="unbegrenzt"
            onChange={(e) => set("maxRedemptions", e.target.value ? parseInt(e.target.value) : null)} />
        </Field>
        <Field label="Max. pro Karte">
          <Input type="number" min={1} value={r.maxPerCard}
            onChange={(e) => set("maxPerCard", parseInt(e.target.value || "1"))} />
        </Field>
      </div>

      {r.kind === "coupon" && (
        <div className="border-t border-[var(--color-surface-container)] pt-3 space-y-3">
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Gutschein-Code" hint="Wird dem Gast angezeigt / im Kassensystem eingegeben.">
              <Input
                maxLength={32}
                placeholder="z. B. HERBST2026"
                value={r.couponCode ?? ""}
                onChange={(e) => set("couponCode", e.target.value.toUpperCase() || null)}
                className="font-mono"
              />
            </Field>
            <Field label="Art des Gutscheins">
              <select
                className="w-full border border-[var(--color-surface-container)] rounded-md px-3 py-2 text-sm bg-[var(--color-surface-container-lowest)]"
                value={r.couponType ?? ""}
                onChange={(e) => set("couponType", (e.target.value || null) as Reward["couponType"])}
              >
                <option value="">— wählen —</option>
                <option value="percent">Prozent-Rabatt</option>
                <option value="fixed_cents">Fester Euro-Rabatt</option>
                <option value="free_item">Gratis-Artikel</option>
                <option value="custom">Eigene Regel</option>
              </select>
            </Field>
          </div>
          {(r.couponType === "percent" || r.couponType === "fixed_cents") && (
            <Field label={r.couponType === "percent" ? "Prozent (0–100)" : "Rabatt in Euro"}>
              <Input
                type="number"
                min={0}
                max={r.couponType === "percent" ? 100 : 100_000}
                step={r.couponType === "percent" ? 1 : 0.01}
                value={r.couponType === "percent" ? r.couponValue : (r.couponValue / 100).toFixed(2)}
                onChange={(e) => {
                  const val = parseFloat(e.target.value || "0");
                  set("couponValue", r.couponType === "percent" ? Math.round(val) : Math.round(val * 100));
                }}
              />
            </Field>
          )}
        </div>
      )}

      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Gültig ab" hint="Leer = sofort">
          <Input
            type="datetime-local"
            value={r.validFrom ? r.validFrom.slice(0, 16) : ""}
            onChange={(e) => set("validFrom", e.target.value ? new Date(e.target.value).toISOString() : null)}
          />
        </Field>
        <Field label="Gültig bis" hint="Leer = unbegrenzt">
          <Input
            type="datetime-local"
            value={r.validUntil ? r.validUntil.slice(0, 16) : ""}
            onChange={(e) => set("validUntil", e.target.value ? new Date(e.target.value).toISOString() : null)}
          />
        </Field>
      </div>

      <div className="grid sm:grid-cols-2 gap-3">
        <Field label="Sortierreihenfolge">
          <Input type="number" min={0} value={r.sortOrder}
            onChange={(e) => set("sortOrder", parseInt(e.target.value || "0"))} />
        </Field>
        <Field label="Bild-URL (optional)">
          <Input value={r.imageUrl ?? ""} onChange={(e) => set("imageUrl", e.target.value || null)} />
        </Field>
      </div>

      <Toggle label="Aktiv" checked={r.active} onChange={(v) => set("active", v)} />

      <div className="flex items-center gap-2 pt-2 border-t border-[var(--color-surface-container)]">
        <Button onClick={() => onSave(r)} disabled={!r.title.trim()}>Speichern</Button>
        <Button variant="secondary" onClick={onCancel}>Abbrechen</Button>
        {onDelete && (
          <Button variant="secondary" onClick={onDelete} className="ml-auto text-[var(--color-error)]">
            <Trash2 className="w-4 h-4" /> Löschen
          </Button>
        )}
      </div>
    </div>
  );
}
