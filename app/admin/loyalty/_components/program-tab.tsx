"use client";

import { useEffect, useState } from "react";
import { Check, Copy, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAdminStore } from "@/lib/store";
import { cn } from "@/lib/utils";
import { EuroInput, RewardsSection } from "./rewards-section";
import { Field, NOT_ACTIVE, Note, NumberInput, Section, Toggle, controlCls, num } from "./shared";
import { fieldErrorsOf, loyaltyError, loyaltyRequest } from "./request";
import type { CardRow, Program } from "./types";

type Editable = Omit<Program, "id" | "slug" | "active" | "cardSequence" | "meta">;

function editable(program: Program): Editable {
  const { id: _id, slug: _slug, active: _active, cardSequence: _seq, meta: _meta, ...rest } = program;
  void _id; void _slug; void _active; void _seq; void _meta;
  return rest;
}

const HEX = /^#[0-9a-fA-F]{6}$/;

/** In which section a field lives, so a refused save can open it. */
const SECTION_OF: Record<string, string> = {
  mode: "mode", stampsRequired: "mode", pointsPerVisit: "mode", pointsPerEuro: "mode", minSpendCents: "mode", rewardPointsCost: "mode",
  unitNameSingular: "names", unitNamePlural: "names",
  earnMode: "earn", earnCooldownMinutes: "earn", maxEarnPerDay: "earn", welcomeBonus: "earn", birthdayBonus: "earn",
  rewardTitle: "reward", rewardDescription: "reward", terms: "reward",
  signupConsentText: "signup", signupWelcomeMessage: "signup",
  expiryMonths: "expiry", inactivityMonths: "expiry", remindBeforeExpiryDays: "expiry",
  primaryColor: "look", passTextColor: "look", logoUrl: "look", heroUrl: "look", cardHeroMessage: "look",
  passExtraInfo: "wallet",
};

export function ProgramTab({
  program,
  cards,
  readOnly,
  onSaved,
  onDirty,
}: {
  program: Program;
  cards: CardRow[];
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
  const balanceInSavedMode = cards.filter((c) => (program.mode === "stamp" ? c.stampCount : c.pointsBalance) > 0).length;

  function localErrors(): Record<string, string> {
    const e: Record<string, string> = {};
    if (p.primaryColor && !HEX.test(p.primaryColor)) e.primaryColor = "Bitte eine Farbe wie #14422b eingeben.";
    if (p.passTextColor && !HEX.test(p.passTextColor)) e.passTextColor = "Bitte eine Farbe wie #ffffff eingeben.";
    if (p.pointsPerEuro && !/^\d{1,3}([.,]\d{1,2})?$/.test(p.pointsPerEuro.trim())) {
      e.pointsPerEuro = "Bitte eine Zahl wie 1 oder 1,5 eingeben (höchstens zwei Nachkommastellen).";
    }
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
    if (modeChanged && cards.length > 0 && !confirmedMode) {
      setAskMode(true);
      return;
    }
    setAskMode(false);
    setSaving(true);
    try {
      const next = await loyaltyRequest<Program>("/api/admin/loyalty/program", {
        method: "PUT",
        body: { ...p, pointsPerEuro: p.pointsPerEuro ? p.pointsPerEuro.trim().replace(",", ".") : null },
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
  const inactive = (text: string) => `${NOT_ACTIVE}. ${text}`;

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
          {modeChanged && cards.length > 0 && (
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
              <Field label="Punkte pro Euro Umsatz" hint={inactive("Leer lassen, wenn nur Besuche zählen.")} error={errors.pointsPerEuro}>
                <input inputMode="decimal" placeholder="z. B. 1,5" value={p.pointsPerEuro ?? ""} onChange={(e) => set("pointsPerEuro", e.target.value.trim() || null)} className={controlCls} aria-invalid={!!errors.pointsPerEuro || undefined} />
              </Field>
              <Field label="Mindestumsatz in Euro" hint={inactive("Darunter gäbe es keine Punkte.")} error={errors.minSpendCents}>
                <EuroInput key={saved.minSpendCents} cents={p.minSpendCents} onChange={(c) => set("minSpendCents", c)} disabled={readOnly} />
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
          <Toggle
            label="Automatisch als eingelöst markieren"
            description={inactive("Belohnungen löst immer das Team ein.")}
            checked={p.rewardAutoRedeem}
            onChange={(v) => set("rewardAutoRedeem", v)}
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
          <Field label="Art der Gutschrift" hint={inactive("Gutschriften trägt immer das Team ein.")} error={errors.earnMode}>
            <select className={controlCls} value={p.earnMode} onChange={(e) => set("earnMode", e.target.value as Program["earnMode"])}>
              <option value="manual">Das Team trägt die Gutschrift ein</option>
              <option value="auto_on_reservation">Automatisch bei bestätigter Reservierung</option>
              <option value="auto_on_completed">Automatisch, wenn der Gast erschienen ist</option>
            </select>
          </Field>
          <Field label="Geburtstagsbonus" hint={inactive("Geburtstage werden noch nicht erfasst.")} error={errors.birthdayBonus} className="max-w-[16rem]">
            <NumberInput value={p.birthdayBonus} onChange={(v) => set("birthdayBonus", v ?? 0)} emptyValue={0} min={0} max={1000} />
          </Field>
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
          <Toggle
            label="Geburtstag abfragen"
            description={inactive("Der Geburtstag wird nicht abgefragt und nicht gespeichert.")}
            checked={p.signupRequireBirthday}
            onChange={(v) => set("signupRequireBirthday", v)}
          />
          <Field label="Eigener Text zur Einwilligung" hint="Leer: der Standardtext. Gäste bestätigen ihn mit einem Häkchen." error={errors.signupConsentText}>
            <textarea className={controlCls} rows={2} maxLength={2000} value={p.signupConsentText ?? ""} onChange={(e) => set("signupConsentText", e.target.value || null)} />
          </Field>
          <Field label="Willkommenstext in der E-Mail" hint={inactive("Die E-Mail zur Karte hat einen festen Text.")} error={errors.signupWelcomeMessage}>
            <textarea className={controlCls} rows={2} maxLength={2000} value={p.signupWelcomeMessage ?? ""} onChange={(e) => set("signupWelcomeMessage", e.target.value || null)} />
          </Field>
        </Section>

        <Section key={sectionKey("expiry")} title="Gültigkeit" description="Wie lange Karten gelten." defaultOpen={opened("expiry", false)}>
          <div className="grid sm:grid-cols-3 gap-3">
            <Field label="Gültigkeit in Monaten" hint="Leer: Karten laufen nicht ab. Gilt für neue Karten." error={errors.expiryMonths}>
              <NumberInput value={p.expiryMonths} onChange={(v) => set("expiryMonths", v && v > 0 ? v : null)} emptyValue={null} min={1} max={240} placeholder="unbegrenzt" invalid={!!errors.expiryMonths} />
            </Field>
            <Field label="Ablauf ohne Nutzung (Monate)" hint={inactive("Karten laufen nicht von selbst ab.")} error={errors.inactivityMonths}>
              <NumberInput value={p.inactivityMonths} onChange={(v) => set("inactivityMonths", v && v > 0 ? v : null)} emptyValue={null} min={1} max={240} placeholder="aus" />
            </Field>
            <Field label="Erinnerung vor Ablauf (Tage)" hint={inactive("Es wird keine Erinnerung gesendet.")} error={errors.remindBeforeExpiryDays}>
              <NumberInput value={p.remindBeforeExpiryDays} onChange={(v) => set("remindBeforeExpiryDays", v ?? 0)} emptyValue={0} min={0} max={365} />
            </Field>
          </div>
        </Section>

        <Section key={sectionKey("look")} title="Erscheinungsbild" description="Farbe und Logo der Karte." defaultOpen={opened("look", false)}>
          <div className="grid sm:grid-cols-2 gap-3">
            <ColorField label="Farbe der Karte" hint="Leer: die Farbe des Restaurants." value={p.primaryColor} fallback="#14422b" error={errors.primaryColor} onChange={(v) => set("primaryColor", v)} />
            <ColorField
              label="Textfarbe im Wallet-Pass"
              hint={inactive("Der Pass wählt die Textfarbe selbst.")}
              value={p.passTextColor}
              fallback="#ffffff"
              error={errors.passTextColor}
              onChange={(v) => set("passTextColor", v)}
            />
          </div>
          <Field label="Adresse des Logos" hint="Quadratisch, mindestens 512 × 512 Pixel. Leer: das Logo des Restaurants." error={errors.logoUrl}>
            <input value={p.logoUrl ?? ""} onChange={(e) => set("logoUrl", e.target.value.trim() || null)} placeholder="https://…" className={controlCls} />
          </Field>
          <Field label="Adresse des Titelbilds" hint={inactive("Die Seiten zeigen das Titelbild der Buchungsseite.")} error={errors.heroUrl}>
            <input value={p.heroUrl ?? ""} onChange={(e) => set("heroUrl", e.target.value.trim() || null)} placeholder="https://…" className={controlCls} />
          </Field>
          <Field label="Zeile auf der Karte" hint="Höchstens 120 Zeichen, zum Beispiel „Vielen Dank für Ihre Treue.“" error={errors.cardHeroMessage}>
            <input maxLength={120} value={p.cardHeroMessage ?? ""} onChange={(e) => set("cardHeroMessage", e.target.value || null)} className={controlCls} />
          </Field>
        </Section>

        <Section
          key={sectionKey("wallet")}
          title="Benachrichtigungen und Wallet-Pass"
          description={`${NOT_ACTIVE}: Diese Angaben werden gespeichert, aber noch nicht angewendet.`}
          defaultOpen={opened("wallet", false)}
        >
          {!program.meta.wallet.apple && !program.meta.wallet.google && (
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              Wallet-Pässe sind auf diesem Server nicht eingerichtet. Gäste erhalten ihre Karte als Seite mit QR-Code.
            </p>
          )}
          <Toggle label="E-Mail, sobald eine Belohnung erreicht ist" checked={p.notifyOnReward} onChange={(v) => set("notifyOnReward", v)} />
          <Toggle label="E-Mail bei jeder Gutschrift" checked={p.notifyOnEarn} onChange={(v) => set("notifyOnEarn", v)} />
          <Toggle label="Telefonnummer des Restaurants auf der Rückseite des Passes" checked={p.passBackPhone} onChange={(v) => set("passBackPhone", v)} />
          <Toggle label="Website auf der Rückseite des Passes" checked={p.passBackWebsite} onChange={(v) => set("passBackWebsite", v)} />
          <Toggle label="Instagram auf der Rückseite des Passes" checked={p.passBackInstagram} onChange={(v) => set("passBackInstagram", v)} />
          <Field label="Weiterer Text auf der Rückseite des Passes" error={errors.passExtraInfo}>
            <textarea className={controlCls} rows={3} maxLength={2000} value={p.passExtraInfo ?? ""} onChange={(e) => set("passExtraInfo", e.target.value || null)} />
          </Field>
        </Section>
      </fieldset>

      {!readOnly && (
        <div className="sticky bottom-0 -mx-4 sm:-mx-8 px-4 sm:px-8 py-3 mt-4 bg-[var(--color-surface)]/95 backdrop-blur" data-testid="loyalty-save-bar">
          {askMode ? (
            <div role="alertdialog" aria-label="Belohnungsart wechseln" className="flex flex-wrap items-center gap-3 justify-end">
              <p className="text-sm flex-1 min-w-[14rem]">
                Belohnungsart wechseln? Alle {num(cards.length)} Karten zeigen danach ihr Guthaben in{" "}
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
