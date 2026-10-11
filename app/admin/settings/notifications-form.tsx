"use client";

import { useEffect, useState } from "react";
import { Loader2, Plus, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input, Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api, ApiError, type NotificationSettingsAnswer } from "@/lib/api";
import { cn } from "@/lib/utils";
import type { NewReservationMode, NotificationSettings } from "@/lib/events/mail/kinds";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { useAccess } from "@/components/access-provider";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { ReadOnlyNote, SaveRow, readableError } from "./save-helpers";

type SwitchKey = "newRequest" | "guestCancellation" | "eventSignup" | "activityBooking";

const SWITCHES: { key: SwitchKey; title: string; text: string }[] = [
  {
    key: "newRequest",
    title: "Neue Anfragen",
    text: "Ein Gast fragt online an und wartet auf Ihre Bestätigung. Die E-Mail führt direkt zur Anfrage. Ist eine Anfrage am Tag vor dem Besuch noch offen, erinnern wir Sie auch dann daran, wenn diese E-Mail ausgeschaltet ist: Dem Gast wurde eine Antwort zugesagt.",
  },
  {
    key: "guestCancellation",
    title: "Stornierungen durch Gäste",
    text: "Ein Gast storniert über den Link in seiner E-Mail. Der Tisch ist dann wieder frei.",
  },
  {
    key: "eventSignup",
    title: "Anmeldungen zu Veranstaltungen",
    text: "Ein Gast meldet sich online für eine Ihrer Veranstaltungen an.",
  },
  {
    key: "activityBooking",
    title: "Buchungen von Aktivitäten",
    text: "Ein Gast bucht online eine Aktivität oder fragt eine an.",
  },
];

const MAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]+$/;

function same(a: NotificationSettings, b: NotificationSettings): boolean {
  return (
    a.newRequest === b.newRequest &&
    a.newReservation === b.newReservation &&
    a.guestCancellation === b.guestCancellation &&
    a.eventSignup === b.eventSignup &&
    a.activityBooking === b.activityBooking &&
    a.recipients.length === b.recipients.length &&
    a.recipients.every((address, i) => address === b.recipients[i])
  );
}

/** What is sent: the typed addresses, trimmed, without empty rows. */
function cleaned(form: NotificationSettings): NotificationSettings {
  return { ...form, recipients: form.recipients.map((a) => a.trim().toLowerCase()).filter(Boolean) };
}

/** Settings tab "Benachrichtigungen": which mails the restaurant gets and where they go. */
export function NotificationsForm() {
  const { can } = useAccess();
  const canEdit = can("settings.profile");
  const save = useAsyncAction();

  const [loaded, setLoaded] = useState<NotificationSettingsAnswer | null>(null);
  const [form, setForm] = useState<NotificationSettings | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [recipientError, setRecipientError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.admin
      .getNotificationSettings()
      .then((answer) => {
        if (cancelled) return;
        setLoaded(answer);
        setForm(answer.settings);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(readableError(err, "Die Benachrichtigungen konnten nicht geladen werden."));
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const dirty = !!loaded && !!form && !same(cleaned(form), loaded.settings);
  const unsaved = useUnsavedChanges(dirty);

  if (loadError) {
    return <p className="text-sm text-[var(--color-error)]" role="alert">{loadError}</p>;
  }
  if (!loaded || !form) {
    return <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" aria-label="Lädt" />;
  }

  const max = loaded.maxRecipients;

  function patch(part: Partial<NotificationSettings>) {
    setForm((f) => (f ? { ...f, ...part } : f));
  }

  function setRecipient(index: number, value: string) {
    setRecipientError(null);
    patch({ recipients: form!.recipients.map((a, i) => (i === index ? value : a)) });
  }

  async function submit() {
    const data = cleaned(form!);
    if (data.recipients.some((a) => !MAIL.test(a))) {
      setRecipientError("Bitte geben Sie gültige E-Mail-Adressen ein.");
      save.setError("Bitte prüfen Sie die markierten Angaben.");
      return;
    }
    if (new Set(data.recipients).size !== data.recipients.length) {
      setRecipientError("Jede Adresse bitte nur einmal.");
      save.setError("Bitte prüfen Sie die markierten Angaben.");
      return;
    }
    setRecipientError(null);
    await save.run(async () => {
      try {
        const answer = await api.admin.updateNotificationSettings(data);
        setLoaded(answer);
        setForm(answer.settings);
      } catch (err) {
        if (err instanceof ApiError && err.fieldErrors?.recipients) setRecipientError(err.fieldErrors.recipients);
        throw new Error(readableError(err, "Die Benachrichtigungen konnten nicht gespeichert werden."));
      }
    }, "notifications");
  }

  const fallback = loaded.fallback;
  const fallbackText =
    fallback.source === "restaurant"
      ? `Ohne eigene Angabe gehen die E-Mails an die Adresse aus Ihrem Profil: ${fallback.addresses.join(", ")}.`
      : fallback.source === "owners"
        ? `Im Profil ist keine E-Mail-Adresse hinterlegt. Ohne eigene Angabe gehen die E-Mails an die Inhaber: ${fallback.addresses.join(", ")}.`
        : null;

  return (
    <section className="@container max-w-lg space-y-6">
      <div>
        <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-2">
          Benachrichtigungen per E-Mail
        </h3>
        <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed mb-5">
          platzeo schreibt Ihnen, wenn ein Gast online anfragt, reserviert oder storniert. Was Ihr Team selbst
          einträgt, wird nicht gemeldet.
        </p>
        {!canEdit && <div className="mb-4"><ReadOnlyNote what="die Benachrichtigungen" /></div>}

        {/* Where the mails go */}
        <div className="space-y-3">
          <p className="text-sm font-medium text-[var(--color-on-surface)]">Empfänger</p>
          {form.recipients.map((address, index) => (
            <div key={index} className="flex items-end gap-2">
              <div className="flex-1 min-w-0">
                <Input
                  aria-label={`E-Mail-Adresse ${index + 1}`}
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  maxLength={255}
                  placeholder="reservierung@ihr-restaurant.de"
                  disabled={!canEdit}
                  value={address}
                  onChange={(e) => setRecipient(index, e.target.value)}
                />
              </div>
              <button
                type="button"
                aria-label={`Adresse ${index + 1} entfernen`}
                title="Adresse entfernen"
                disabled={!canEdit}
                onClick={() => {
                  setRecipientError(null);
                  patch({ recipients: form.recipients.filter((_, i) => i !== index) });
                }}
                className="w-10 h-10 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)] transition-colors cursor-pointer flex-shrink-0 disabled:opacity-50"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          ))}
          {recipientError && (
            <p className="text-xs text-[var(--color-error)]" role="alert">{recipientError}</p>
          )}
          {form.recipients.length === 0 &&
            (fallbackText ? (
              <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed break-words">{fallbackText}</p>
            ) : (
              <p className="text-sm text-[var(--color-on-surface)] leading-relaxed pl-3 border-l-4 border-[var(--color-status-pending)]">
                Es ist keine E-Mail-Adresse hinterlegt, deshalb wird zurzeit nichts gesendet. Tragen Sie hier eine
                Adresse ein oder ergänzen Sie die E-Mail-Adresse im Profil.
              </p>
            ))}
          {canEdit && form.recipients.length < max && (
            <button
              type="button"
              onClick={() => patch({ recipients: [...form.recipients, ""] })}
              className="flex items-center gap-1.5 min-h-10 text-sm text-[var(--color-primary)] hover:underline cursor-pointer"
            >
              <Plus className="w-3.5 h-3.5" />
              {form.recipients.length === 0 ? "Eigene Adresse angeben" : "Weitere Adresse"}
            </button>
          )}
          {form.recipients.length > 0 && (
            <p className="text-xs text-[var(--color-on-surface-variant)]">
              Bis zu {max} Adressen. Alle erhalten dieselben E-Mails.
            </p>
          )}
        </div>
      </div>

      {/* What is sent */}
      <div>
        <SwitchRow
          title={SWITCHES[0].title}
          text={SWITCHES[0].text}
          checked={form.newRequest}
          disabled={!canEdit}
          onChange={(on) => patch({ newRequest: on })}
        />

        <div className="py-3 border-t border-[var(--color-surface-container)]">
          <Select
            label="Neue Reservierungen"
            value={form.newReservation}
            disabled={!canEdit}
            onChange={(e) => patch({ newReservation: e.target.value as NewReservationMode })}
            options={[
              { value: "each", label: "Jede einzeln" },
              { value: "daily", label: "Als Übersicht am Morgen" },
              { value: "off", label: "Keine E-Mail" },
            ]}
          />
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-2 leading-relaxed">
            {form.newReservation === "daily"
              ? "Statt einzelner E-Mails erhalten Sie morgens ab 7 Uhr eine Übersicht mit allen Reservierungen des Tages. An Tagen ohne Reservierung kommt keine."
              : form.newReservation === "off"
                ? "Für Reservierungen, die sofort bestätigt sind, kommt keine E-Mail. Anfragen und Stornierungen sind davon nicht betroffen."
                : "Für jede Online-Reservierung, die sofort bestätigt ist, kommt eine E-Mail. Sie müssen darauf nichts tun."}
          </p>
        </div>

        {SWITCHES.slice(1).map((s) => (
          <SwitchRow
            key={s.key}
            title={s.title}
            text={s.text}
            checked={form[s.key]}
            disabled={!canEdit}
            onChange={(on) => patch({ [s.key]: on })}
          />
        ))}
      </div>

      <SaveRow
        saved={save.success === "notifications"}
        saving={save.pending}
        disabled={!canEdit || !dirty}
        error={save.error}
        onSave={() => void submit()}
      />

      <Modal open={unsaved.pendingHref !== null} onClose={unsaved.stay} title="Ungespeicherte Änderungen" className="max-w-md">
        <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
          Ihre Änderungen an den Benachrichtigungen sind noch nicht gespeichert. Wenn Sie die Seite verlassen, gehen sie verloren.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={unsaved.stay}>Auf der Seite bleiben</Button>
          <Button variant="destructive" onClick={unsaved.leave}>Verwerfen und verlassen</Button>
        </div>
      </Modal>
    </section>
  );
}

function SwitchRow({
  title,
  text,
  checked,
  disabled,
  onChange,
}: {
  title: string;
  text: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 border-t border-[var(--color-surface-container)]">
      <div>
        <p className="text-sm font-medium text-[var(--color-on-surface)]">{title}</p>
        <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5 leading-relaxed">{text}</p>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={title}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        // The pseudo-element makes the 44 × 24 switch a 44 × 44 touch target.
        className={cn(
          "relative inline-flex h-6 w-11 items-center rounded-full transition-colors flex-shrink-0 cursor-pointer",
          "before:absolute before:-inset-y-2.5 before:inset-x-0 before:content-['']",
          "disabled:opacity-50 disabled:cursor-not-allowed",
          checked ? "bg-[var(--color-primary)]" : "bg-[var(--color-surface-container-high)]",
        )}
      >
        <span
          className={cn(
            "inline-block h-4 w-4 transform rounded-full bg-white transition-transform",
            checked ? "translate-x-6" : "translate-x-1",
          )}
        />
      </button>
    </div>
  );
}
