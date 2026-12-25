"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api, ApiError } from "@/lib/api";
import type { AdminRestaurant } from "@/lib/api-types";
import { restaurantUpdateSchema, zodFieldErrors } from "@/lib/validations";
import { restaurantOrigin } from "@/lib/restaurant-url";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { useAccess } from "@/components/access-provider";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { ReadOnlyNote, SaveRow, readableError } from "./save-helpers";

// Months an old address keeps redirecting (lib/slug-redirects.ts).
const REDIRECT_MONTHS = 12;

interface ProfileRestaurant {
  name?: string | null;
  description?: string | null;
  address?: string | null;
  city?: string | null;
  phone?: string | null;
  email?: string | null;
  slug: string;
  slugRedirects?: { oldSlug: string; expiresAt: string }[];
}

const FIELDS = ["name", "description", "address", "city", "phone", "email", "slug"] as const;
type Field = (typeof FIELDS)[number];

function host(slug: string): string {
  return restaurantOrigin(slug).replace(/^https?:\/\//, "");
}

function formatDay(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });
}

/** Profile tab of the settings: name, contact, address and web address. */
export function ProfileForm({
  restaurant,
  onSaved,
}: {
  restaurant: ProfileRestaurant;
  onSaved: (updated: AdminRestaurant) => void;
}) {
  const { can } = useAccess();
  const canEdit = can("settings.profile");
  const save = useAsyncAction();

  const initial = (): Record<Field, string> => ({
    name: restaurant.name ?? "",
    description: restaurant.description ?? "",
    address: restaurant.address ?? "",
    city: restaurant.city ?? "",
    phone: restaurant.phone ?? "",
    email: restaurant.email ?? "",
    slug: restaurant.slug,
  });
  const [values, setValues] = useState<Record<Field, string>>(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [confirmSlug, setConfirmSlug] = useState(false);

  const saved = initial();
  const changed = FIELDS.filter((f) => values[f] !== saved[f]);
  const dirty = changed.length > 0;
  const unsaved = useUnsavedChanges(dirty);
  const slugChanged = values.slug !== restaurant.slug;

  function set(field: Field, value: string) {
    setValues((v) => ({ ...v, [field]: value }));
    setErrors((e) => {
      if (!(field in e)) return e;
      const next = { ...e };
      delete next[field];
      return next;
    });
  }

  function payload(): Record<string, string> {
    const data: Record<string, string> = {};
    for (const f of changed) data[f] = f === "slug" ? values[f].trim().toLowerCase() : values[f].trim();
    return data;
  }

  /** Checks the form; a changed web address is confirmed before it is sent. */
  function submit() {
    const data = payload();
    const checked = restaurantUpdateSchema.safeParse(data);
    if (!checked.success) {
      setErrors(zodFieldErrors(checked.error));
      save.setError("Bitte prüfen Sie die markierten Angaben.");
      return;
    }
    setErrors({});
    if ("slug" in data) setConfirmSlug(true);
    else void send(data);
  }

  async function send(data: Record<string, string>) {
    await save.run(async () => {
      try {
        const updated = await api.admin.updateRestaurant(data);
        onSaved(updated);
        // What the server stored (trimmed, lower-cased) is the new baseline.
        setValues({
          name: updated.name ?? "",
          description: updated.description ?? "",
          address: updated.address ?? "",
          city: updated.city ?? "",
          phone: updated.phone ?? "",
          email: updated.email ?? "",
          slug: updated.slug,
        });
      } catch (err) {
        if (err instanceof ApiError && err.fieldErrors) setErrors(err.fieldErrors);
        throw new Error(readableError(err, "Das Profil konnte nicht gespeichert werden."));
      }
    }, "profile");
  }

  const redirects = restaurant.slugRedirects ?? [];

  return (
    // `@container`: the two-column rows follow the width of this column. On
    // a portrait tablet the window is 820 px wide but the column only 300.
    <section className="@container max-w-lg space-y-6">
      <div>
        <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">
          Restaurantprofil
        </h3>
        {!canEdit && <div className="mb-4"><ReadOnlyNote what="das Profil" /></div>}
        <div className="space-y-5">
          <Input label="Name" value={values.name} maxLength={120} disabled={!canEdit} onChange={(e) => set("name", e.target.value)} error={errors.name} />
          <div className="flex flex-col gap-1">
            <label htmlFor="beschreibung" className="text-sm font-medium text-[var(--color-on-surface-variant)]">
              Beschreibung
            </label>
            {/* As tall as its text: one line cut a sentence off. */}
            <textarea
              id="beschreibung"
              value={values.description}
              maxLength={2000}
              rows={2}
              disabled={!canEdit}
              onChange={(e) => set("description", e.target.value)}
              aria-invalid={errors.description ? true : undefined}
              aria-describedby={errors.description ? "beschreibung-error" : undefined}
              className="input-underline w-full py-2 text-sm pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent resize-none [field-sizing:content] min-h-11 max-h-60"
            />
            {errors.description && (
              <p id="beschreibung-error" className="text-xs text-[var(--color-error)] mt-0.5">{errors.description}</p>
            )}
          </div>
          <div className="grid grid-cols-1 @md:grid-cols-[2fr_1fr] gap-4">
            <Input
              label="Straße und Hausnummer"
              value={values.address}
              maxLength={300}
              autoComplete="street-address"
              placeholder="Kirchgasse 3"
              disabled={!canEdit}
              onChange={(e) => set("address", e.target.value)}
              error={errors.address}
            />
            <Input
              label="PLZ und Ort"
              value={values.city}
              maxLength={120}
              placeholder="65185 Wiesbaden"
              disabled={!canEdit}
              onChange={(e) => set("city", e.target.value)}
              error={errors.city}
            />
          </div>
          <p className="text-xs text-[var(--color-on-surface-variant)] -mt-3">
            So steht die Adresse in den E-Mails an Ihre Gäste und auf der Buchungsseite.
            Steht der Ort schon im ersten Feld, wird er nicht doppelt ausgegeben.
          </p>
          <div className="grid grid-cols-1 @md:grid-cols-2 gap-4">
            <Input
              label="Telefon"
              type="tel"
              inputMode="tel"
              value={values.phone}
              maxLength={50}
              placeholder="0611 123456"
              disabled={!canEdit}
              onChange={(e) => set("phone", e.target.value)}
              error={errors.phone}
            />
            <Input
              label="E-Mail"
              type="email"
              inputMode="email"
              value={values.email}
              disabled={!canEdit}
              onChange={(e) => set("email", e.target.value)}
              error={errors.email}
            />
          </div>
          <p className="text-xs text-[var(--color-on-surface-variant)] -mt-3">
            Das sind die Kontaktdaten Ihres Restaurants für Gäste, nicht Ihre Anmeldedaten. Antworten auf die
            E-Mails an Ihre Gäste gehen an diese E-Mail-Adresse. Wenn online gerade nicht gebucht werden kann,
            nennt die Buchungsseite die Telefonnummer, ohne Telefonnummer die E-Mail-Adresse.
          </p>

          <div>
            <Input
              label="Web-Adresse"
              value={values.slug}
              maxLength={63}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              disabled={!canEdit}
              onChange={(e) => set("slug", e.target.value)}
              error={errors.slug}
            />
            <p className="text-xs text-[var(--color-on-surface-variant)] mt-2 break-words">
              Ihre Buchungsseite: <span className="text-[var(--color-on-surface)]">{host(values.slug.trim().toLowerCase() || restaurant.slug)}</span>
            </p>
            {slugChanged ? (
              <p className="text-xs text-[var(--color-on-surface)] mt-2">
                Sie ändern die Adresse Ihrer Buchungsseite. Links, QR-Codes und eingebettete Formulare mit {host(restaurant.slug)} leiten
                danach noch {REDIRECT_MONTHS} Monate auf die neue Adresse weiter.
              </p>
            ) : (
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">
                Nur Kleinbuchstaben, Zahlen und Bindestriche. Ändern Sie die Adresse nur, wenn es nötig ist: sie steht in
                jeder Bestätigungs-E-Mail, auf gedruckten QR-Codes und im Einbettungscode auf Ihrer Website.
              </p>
            )}
            {redirects.length > 0 && (
              <p className="text-xs text-[var(--color-on-surface-variant)] mt-2">
                Frühere Adressen, die noch hierher weiterleiten:{" "}
                {redirects.map((r, i) => (
                  <span key={r.oldSlug}>
                    {i > 0 ? ", " : ""}
                    {host(r.oldSlug)} (bis {formatDay(r.expiresAt)})
                  </span>
                ))}
              </p>
            )}
          </div>
        </div>
      </div>

      <SaveRow
        saved={save.success === "profile"}
        saving={save.pending}
        disabled={!canEdit || !dirty}
        error={save.error}
        onSave={submit}
      />

      <Modal open={confirmSlug} onClose={() => setConfirmSlug(false)} title="Web-Adresse ändern?" className="max-w-md">
        <div className="space-y-3 text-sm text-[var(--color-on-surface)] leading-relaxed">
          <p>
            Ihre Buchungsseite ist dann unter <strong className="break-words">{host(values.slug.trim().toLowerCase())}</strong> erreichbar.
          </p>
          <p>
            Die bisherige Adresse <span className="break-words">{host(restaurant.slug)}</span> leitet noch {REDIRECT_MONTHS} Monate
            dorthin weiter. So lange funktionieren Links in bereits versendeten E-Mails (auch die Wallet-Schaltflächen
            in Treuekarten-Mails), gedruckte QR-Codes und eingebettete Formulare weiter. Danach wird die alte Adresse
            frei.
          </p>
          <p>
            Treuekarten, die Gäste schon in Apple Wallet oder Google Wallet gespeichert haben, gelten mit demselben
            QR-Code weiter. Karten in Google Wallet werden wie bisher aktualisiert. Eine Karte in Apple Wallet holt
            ihre Aktualisierungen über die alte Adresse und wechselt zur neuen, sobald sich auf ihr etwas ändert;
            ändert sich in den {REDIRECT_MONTHS} Monaten nichts, zeigt sie danach keine neuen Stände mehr an, gilt
            an der Kasse aber weiter.
          </p>
          <p>
            Bitte tauschen Sie die Adresse in dieser Zeit überall aus, wo Sie sie selbst eingetragen haben: im
            Einbettungscode auf Ihrer Website, im WordPress-Plugin, bei Google und auf Drucksachen. Zugriffe über die
            API werden nicht weitergeleitet. Die neue Adresse kann nach dem Speichern einige Minuten brauchen, bis sie
            überall erreichbar ist.
          </p>
        </div>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={() => setConfirmSlug(false)}>
            Abbrechen
          </Button>
          <Button
            onClick={() => {
              setConfirmSlug(false);
              void send(payload());
            }}
          >
            Adresse ändern
          </Button>
        </div>
      </Modal>

      <Modal open={unsaved.pendingHref !== null} onClose={unsaved.stay} title="Ungespeicherte Änderungen" className="max-w-md">
        <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
          Ihre Änderungen am Profil sind noch nicht gespeichert. Wenn Sie die Seite verlassen, gehen sie verloren.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={unsaved.stay}>Auf der Seite bleiben</Button>
          <Button variant="destructive" onClick={unsaved.leave}>Verwerfen und verlassen</Button>
        </div>
      </Modal>
    </section>
  );
}
