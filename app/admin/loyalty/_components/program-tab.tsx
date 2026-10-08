"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { RewardsSection } from "./rewards-section";
import { Field, Note, NumberInput, Section, Toggle, controlCls, num } from "./shared";
import { fieldErrorsOf, loyaltyError, loyaltyRequest } from "./request";
import type { Program } from "./types";

/**
 * Settings the programme stores but nothing reads yet (finding LF-09). They
 * are not on this screen. The form neither holds nor sends them, so a save
 * leaves whatever is stored for them as it is; the API still accepts and
 * returns them.
 */
const NOT_IN_FORM = [
  "earnMode",
  "pointsPerEuro",
  "minSpendCents",
  "birthdayBonus",
  "rewardAutoRedeem",
  "signupRequireBirthday",
  "signupWelcomeMessage",
  "inactivityMonths",
  "remindBeforeExpiryDays",
  "notifyOnReward",
  "notifyOnEarn",
  "heroUrl",
  "passTextColor",
  "passBackPhone",
  "passBackWebsite",
  "passBackInstagram",
  "passExtraInfo",
] as const satisfies readonly (keyof Program)[];

type Editable = Omit<Program, "id" | "slug" | "active" | "cardSequence" | "meta" | (typeof NOT_IN_FORM)[number]>;

function editable(program: Program): Editable {
  const { id: _id, slug: _slug, active: _active, cardSequence: _seq, meta: _meta, ...rest } = program;
  void _id; void _slug; void _active; void _seq; void _meta;
  const shown: Partial<Program> = { ...rest };
  for (const key of NOT_IN_FORM) delete shown[key];
  return shown as Editable;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** In which section a field lives, so a refused save can open it. */
const SECTION_OF: Record<string, string> = {
  mode: "mode", stampsRequired: "mode", pointsPerVisit: "mode", rewardPointsCost: "mode",
  unitNameSingular: "names", unitNamePlural: "names",
  earnCooldownMinutes: "earn", maxEarnPerDay: "earn", welcomeBonus: "earn",
  rewardTitle: "reward", rewardDescription: "reward", terms: "reward",
  signupConsentText: "signup",
  expiryMonths: "expiry",
  primaryColor: "look", logoUrl: "look", cardHeroMessage: "look",
};

export function ProgramTab({
  program,
  cardCount,
  cardsWithBalance,
  readOnly,
  onSaved,
  onDirty,
}: {
  program: Program;
  /** How many cards the programme has. */
  cardCount: number;
  /** How many of them have a balance in the programme's current mode. */
  cardsWithBalance: number;
  /** The role may not change the programme, or the add-on is not booked. */
  readOnly: boolean;
  onSaved: (program: Program) => void;
  onDirty: (dirty: boolean) => void;
}) {
  const { showNotice } = useAdminStore();
  const [p, setP] = useState<Editable>(() => editable(program));
  const [saving, setSaving] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [savedFlash, setSavedFlash] = useState(false);
  const [askMode, setAskMode] = useState(false);
  /** Bumped to remount the sections so that the one with the error is open. */
  const [openSection, setOpenSection] = useState<{ key: string; n: number } | null>(null);

  const saved = editable(program);
  const dirty = JSON.stringify(p) !== JSON.stringify(saved);
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  function set<K extends keyof Editable>(key: K, value: Editable[K]) {
    setP((prev) => ({ ...prev, [key]: value }));
    setSavedFlash(false);
    setErrors((prev) => {
      if (!prev[key]) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function setMode(mode: Program["mode"]) {
    setP((prev) => ({
      ...prev,
      mode,
      // The bonus was entered in the other unit: 20 points are not 20 stamps.
      welcomeBonus: mode === program.mode ? saved.welcomeBonus : 0,
    }));
    setSavedFlash(false);
  }

  const unit = p.unitNamePlural?.trim() || (p.mode === "stamp" ? "Stempel" : "Punkte");
  const modeChanged = p.mode !== program.mode;
  const balanceInSavedMode = cardsWithBalance;

  function localErrors(): Record<string, string> {
    const e: Record<string, string> = {};
    if (p.primaryColor && !HEX.test(p.primaryColor)) e.primaryColor = "Bitte eine Farbe wie #14422b eingeben.";
    if (p.mode === "stamp" && p.welcomeBonus >= p.stampsRequired) {
      e.welcomeBonus = `Der Willkommensbonus muss kleiner sein als die ${num(p.stampsRequired)} Stempel bis zur Belohnung.`;
    }
    return e;
  }

  function showErrors(e: Record<string, string>) {
    setErrors(e);
    const first = Object.keys(e)[0];
    const section = first ? SECTION_OF[first] : undefined;
    if (section) setOpenSection((prev) => ({ key: section, n: (prev?.n ?? 0) + 1 }));
  }

  async function save(confirmedMode = false) {
    setError(null);
    const local = localErrors();
    if (Object.keys(local).length > 0) {
      showErrors(local);
      setError(Object.values(local)[0]);
      return;
    }
    if (modeChanged && cardCount > 0 && !confirmedMode) {
      setAskMode(true);
      return;
    }
    setAskMode(false);
    setSaving(true);
    try {
      const next = await loyaltyRequest<Program>("/api/admin/loyalty/program", {
        method: "PUT",
        // Only what the form shows (see NOT_IN_FORM).
        body: p,
      });
      setP(editable(next));
      setErrors({});
      onSaved(next);
      setSavedFlash(true);
      showNotice({ text: "Programm gespeichert." });
    } catch (err) {
      const fields = fieldErrorsOf(err);
      showErrors(fields);
      setError(loyaltyError(err));
    } finally {
      setSaving(false);
    }
  }

  function discard() {
    setP(saved);
    setErrors({});
    setError(null);
    setAskMode(false);
  }

  async function copySignupUrl() {
    try {
      await navigator.clipboard.writeText(program.meta.signupUrl);
      showNotice({ text: "Adresse der Anmeldeseite kopiert." });
    } catch {
      showNotice({ tone: "error", text: `Kopieren nicht möglich. Die Adresse lautet: ${program.meta.signupUrl}` });
    }
  }

  const sectionKey = (key: string) => `${key}:${openSection?.key === key ? openSection.n : 0}`;
  const opened = (key: string, fallback: boolean) => (openSection?.key === key ? true : fallback);

  return (
    <div className="max-w-3xl">
      <fieldset disabled={readOnly} className="min-w-0">
        <Section key={sectionKey("mode")} title="Belohnungsart" description="Wie Gäste Guthaben sammeln." defaultOpen={opened("mode", true)}>
          <div className="grid sm:grid-cols-2 gap-x-6 gap-y-1" role="radiogroup" aria-label="Belohnungsart">
            {(
              [
                ["stamp", "Stempelkarte", "Ein Stempel pro Besuch. Nach einer vollen Karte gibt es die Belohnung."],
                ["points", "Punkte", "Pro Besuch werden Punkte gutgeschrieben. Belohnungen kosten Punkte."],
              ] as const
            ).map(([mode, label, text]) => (
              <label key={mode} className={cn("flex items-start gap-3 py-2 min-h-11", readOnly ? "" : "cursor-pointer")}>
                <input
                  type="radio"
                  name="loyalty-mode"
                  checked={p.mode === mode}
                  onChange={() => setMode(mode)}
                  className="mt-0.5 w-5 h-5 shrink-0 accent-[var(--color-primary)]"
                />
                <span>
                  <span className="block text-sm font-medium">{label}</span>
                  <span className="block text-sm text-[var(--color-on-surface-variant)]">{text}</span>
                </span>
              </label>
            ))}
          </div>
          {modeChanged && cardCount > 0 && (
            <Note tone="warning">
              {balanceInSavedMode > 0
                ? `${num(balanceInSavedMode)} ${balanceInSavedMode === 1 ? "Karte hat" : "Karten haben"} Guthaben in ${program.mode === "stamp" ? "Stempeln" : "Punkten"}. `
                : ""}
              Nach dem Wechsel zeigen alle Karten ihr Guthaben in {p.mode === "stamp" ? "Stempeln" : "Punkten"}, also
              zunächst 0. Das bisherige Guthaben bleibt gespeichert und erscheint wieder, wenn Sie zurückwechseln. Der
              Willkommensbonus wurde auf 0 gesetzt; bitte prüfen Sie ihn unter „Gutschriften“.
            </Note>
          )}

          {p.mode === "stamp" ? (
            <Field label="Stempel bis zur Belohnung" hint="Üblich sind 10." error={errors.stampsRequired} className="max-w-[16rem]">
              <NumberInput value={p.stampsRequired} onChange={(v) => set("stampsRequired", v ?? 10)} emptyValue={10} min={1} max={100} invalid={!!errors.stampsRequired} />
            </Field>
          ) : (
            <div className="grid sm:grid-cols-2 gap-3">
              <Field label="Punkte pro Besuch" hint="So viel schreibt ein Tipp auf „gutschreiben“ gut." error={errors.pointsPerVisit}>
                <NumberInput value={p.pointsPerVisit} onChange={(v) => set("pointsPerVisit", v ?? 1)} emptyValue={1} min={1} max={10000} invalid={!!errors.pointsPerVisit} />
              </Field>
              <Field label="Kosten der Belohnung in Punkten" hint="Ab diesem Guthaben kann der Gast die Belohnung einlösen." error={errors.rewardPointsCost}>
                <NumberInput value={p.rewardPointsCost} onChange={(v) => set("rewardPointsCost", v ?? 0)} emptyValue={0} min={0} max={1_000_000} invalid={!!errors.rewardPointsCost} />
              </Field>
            </div>
          )}
        </Section>

        <Section key={sectionKey("reward")} title="Belohnung" description="Was der Gast bekommt." defaultOpen={opened("reward", true)}>
          <Field label="Titel" error={errors.rewardTitle}>
            <input value={p.rewardTitle} onChange={(e) => set("rewardTitle", e.target.value)} maxLength={200} placeholder="z. B. 1 Hauptgericht gratis" className={controlCls} />
          </Field>
          <Field label="Beschreibung" error={errors.rewardDescription}>
            <textarea className={controlCls} rows={3} value={p.rewardDescription ?? ""} onChange={(e) => set("rewardDescription", e.target.value || null)} />
          </Field>
          <Field label="Bedingungen" hint="Erscheinen klein auf der Anmeldeseite." error={errors.terms}>
            <textarea className={controlCls} rows={2} value={p.terms ?? ""} onChange={(e) => set("terms", e.target.value || null)} />
          </Field>
          <Toggle
            label={p.mode === "stamp" ? "Karte nach dem Einlösen neu beginnen" : "Punkte beim Einlösen abziehen"}
            description={
              p.mode === "stamp"
                ? "Ausgeschaltet bleiben die Stempel stehen und die Belohnung kann mehrmals eingelöst werden."
                : "Ausgeschaltet bleibt das Guthaben stehen; die Einlösung wird nur gezählt."
            }
            checked={p.rewardResetsProgress}
            onChange={(v) => set("rewardResetsProgress", v)}
          />
        </Section>

        <RewardsSection mode={p.mode} unitPlural={unit} readOnly={readOnly} />

        <Section key={sectionKey("names")} title="Benennung" description="Wie die Einheiten heißen, die Gäste sammeln." defaultOpen={opened("names", false)}>
          <div className="grid sm:grid-cols-2 gap-3">
            <Field label="Einzahl" hint={`Leer: „${p.mode === "stamp" ? "Stempel" : "Punkt"}“.`} error={errors.unitNameSingular}>
              <input maxLength={40} placeholder={p.mode === "stamp" ? "Stempel" : "Punkt"} value={p.unitNameSingular ?? ""} onChange={(e) => set("unitNameSingular", e.target.value || null)} className={controlCls} />
            </Field>
            <Field label="Mehrzahl" hint={`Leer: „${p.mode === "stamp" ? "Stempel" : "Punkte"}“.`} error={errors.unitNamePlural}>
              <input maxLength={40} placeholder={p.mode === "stamp" ? "Stempel" : "Punkte"} value={p.unitNamePlural ?? ""} onChange={(e) => set("unitNamePlural", e.target.value || null)} className={controlCls} />
            </Field>
          </div>
          <p className="text-sm text-[var(--color-on-surface-variant)]">Zum Beispiel Sterne, Kronen, Münzen oder Herzen.</p>
        </Section>

        <Section key={sectionKey("earn")} title="Gutschriften" description="Wie oft eine Karte Guthaben bekommt." defaultOpen={opened("earn", false)}>
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Pause zwischen Gutschriften (Minuten)" hint="0: keine Pause." error={errors.earnCooldownMinutes}>
              <NumberInput value={p.earnCooldownMinutes} onChange={(v) => set("earnCooldownMinutes", v ?? 0)} emptyValue={0} min={0} max={1440} invalid={!!errors.earnCooldownMinutes} />
            </Field>
            <Field label="Gutschriften pro Tag" hint="Je Karte und Kalendertag." error={errors.maxEarnPerDay}>
              <NumberInput value={p.maxEarnPerDay} onChange={(v) => set("maxEarnPerDay", v ?? 1)} emptyValue={1} min={1} max={50} invalid={!!errors.maxEarnPerDay} />
            </Field>
            <Field label="Willkommensbonus" hint={`${unit} auf jeder neuen Karte.`} error={errors.welcomeBonus}>
              <NumberInput value={p.welcomeBonus} onChange={(v) => set("welcomeBonus", v ?? 0)} emptyValue={0} min={0} max={1000} invalid={!!errors.welcomeBonus} />
            </Field>
          </div>
        </Section>

        <Section key={sectionKey("signup")} title="Anmeldung" description="Wie Gäste an eine Karte kommen." defaultOpen={opened("signup", false)}>
          <div className="text-sm">
            <p className="font-medium">Adresse der Anmeldeseite</p>
            <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <a href={program.meta.signupUrl} target="_blank" rel="noreferrer" className="text-[var(--color-primary)] underline break-all">
                {program.meta.signupUrl}
              </a>
              <button type="button" onClick={copySignupUrl} className="min-h-11 inline-flex items-center gap-1.5 text-[var(--color-primary)] font-medium hover:underline">
                <Copy className="w-4 h-4" /> Kopieren
              </button>
            </p>
            <p className="text-[var(--color-on-surface-variant)]">
              Geben Sie diese Adresse an Ihre Gäste weiter, zum Beispiel als QR-Code auf dem Tisch oder als Link auf Ihrer
              Website.
            </p>
          </div>
          <Toggle
            label="Gäste können sich selbst anmelden"
            description="Ausgeschaltet gibt nur das Team Karten aus; die Anmeldeseite sagt das den Gästen."
            checked={p.signupPublic}
            onChange={(v) => set("signupPublic", v)}
          />
          <Toggle
            label="Telefonnummer ist Pflicht"
            description="Gilt für die Anmeldeseite und für Karten, die das Team ausgibt."
            checked={p.signupRequirePhone}
            onChange={(v) => set("signupRequirePhone", v)}
          />
          <Field label="Eigener Text zur Einwilligung" hint="Leer: der Standardtext. Gäste bestätigen ihn mit einem Häkchen." error={errors.signupConsentText}>
            <textarea className={controlCls} rows={2} maxLength={2000} value={p.signupConsentText ?? ""} onChange={(e) => set("signupConsentText", e.target.value || null)} />
          </Field>
        </Section>

        <Section key={sectionKey("expiry")} title="Gültigkeit" description="Wie lange Karten gelten." defaultOpen={opened("expiry", false)}>
          <Field label="Gültigkeit in Monaten" hint="Leer: Karten laufen nicht ab. Gilt für neue Karten." error={errors.expiryMonths} className="max-w-[16rem]">
            <NumberInput value={p.expiryMonths} onChange={(v) => set("expiryMonths", v && v > 0 ? v : null)} emptyValue={null} min={1} max={240} placeholder="unbegrenzt" invalid={!!errors.expiryMonths} />
          </Field>
        </Section>

        <Section key={sectionKey("look")} title="Erscheinungsbild" description="Farbe und Logo der Karte." defaultOpen={opened("look", false)}>
          <div className="sm:max-w-[20rem]">
            <ColorField label="Farbe der Karte" hint="Leer: die Farbe des Restaurants." value={p.primaryColor} fallback="#14422b" error={errors.primaryColor} onChange={(v) => set("primaryColor", v)} />
          </div>
          <Field label="Adresse des Logos" hint="Quadratisch, mindestens 512 × 512 Pixel. Leer: das Logo des Restaurants." error={errors.logoUrl}>
            <input value={p.logoUrl ?? ""} onChange={(e) => set("logoUrl", e.target.value.trim() || null)} placeholder="https://…" className={controlCls} />
          </Field>
          <Field label="Zeile auf der Karte" hint="Höchstens 120 Zeichen, zum Beispiel „Vielen Dank für Ihre Treue.“" error={errors.cardHeroMessage}>
            <input maxLength={120} value={p.cardHeroMessage ?? ""} onChange={(e) => set("cardHeroMessage", e.target.value || null)} className={controlCls} />
          </Field>
          {!program.meta.wallet.apple && !program.meta.wallet.google && (
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              Wallet-Pässe sind auf diesem Server nicht eingerichtet. Gäste erhalten ihre Karte als Seite mit QR-Code.
            </p>
          )}
        </Section>
      </fieldset>

      {!readOnly && (
        <div className="sticky bottom-0 -mx-4 sm:-mx-8 px-4 sm:px-8 py-3 mt-4 bg-[var(--color-surface)]/95 backdrop-blur" data-testid="loyalty-save-bar">
          {askMode ? (
            <div role="alertdialog" aria-label="Belohnungsart wechseln" className="flex flex-wrap items-center gap-3 justify-end">
              <p className="text-sm flex-1 min-w-[14rem]">
                Belohnungsart wechseln? Alle {num(cardCount)} Karten zeigen danach ihr Guthaben in{" "}
                {p.mode === "stamp" ? "Stempeln" : "Punkten"}.
              </p>
              <Button variant="secondary" onClick={() => setAskMode(false)}>
                Abbrechen
              </Button>
              <Button onClick={() => save(true)}>Wechseln und speichern</Button>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-3 justify-end">
              <p className="text-sm flex-1 min-w-[12rem]" aria-live="polite">
                {error ? (
                  <span role="alert" className="text-[var(--color-error)]">
                    {error}
                  </span>
                ) : savedFlash && !dirty ? (
                  <span className="text-[var(--color-primary)] inline-flex items-center gap-1">
                    <Check className="w-4 h-4" /> Gespeichert
                  </span>
                ) : dirty ? (
                  <span className="text-[var(--color-on-surface-variant)]">Es gibt ungespeicherte Änderungen.</span>
                ) : null}
              </p>
              {dirty && (
                <Button variant="ghost" onClick={discard} disabled={saving}>
                  Verwerfen
                </Button>
              )}
              <Button onClick={() => save()} disabled={saving || !dirty}>
                {saving && <Loader2 className="w-4 h-4 animate-spin" />}
                Speichern
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function ColorField({
  label,
  hint,
  value,
  fallback,
  error,
  onChange,
}: {
  label: string;
  hint: string;
  value: string | null;
  fallback: string;
  error?: string;
  onChange: (value: string | null) => void;
}) {
  return (
    <Field label={label} hint={hint} error={error}>
      <span className="flex items-center gap-2">
        {/* The text field comes first in the document, so the label belongs to it. */}
        <input value={value ?? ""} placeholder={fallback} onChange={(e) => onChange(e.target.value.trim() || null)} className={`${controlCls} order-2`} aria-invalid={!!error || undefined} />
        <input
          type="color"
          aria-label={`${label} auswählen`}
          value={value && HEX.test(value) ? value : fallback}
          onChange={(e) => onChange(e.target.value)}
          className="order-1 w-11 h-11 shrink-0 rounded-md cursor-pointer border border-[var(--color-outline-variant)] bg-transparent"
        />
      </span>
    </Field>
  );
}
