"use client";

import { useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { AccessRequestError, accessRequest, useAccessAction } from "@/components/admin/access/request";
import { CopyButton, FOCUS, Field, InlineError, InlinePanel, Muted, TextAction } from "@/components/admin/access/ui";
import { SERVICE_LABELS, isNewsletterKind, trackingSettings, type NewsletterKind, type ServiceKind, type TrackingKind } from "@/lib/integrations/services";

export type Service = {
  kind: ServiceKind;
  settings: Record<string, string>;
  lastError: string | null;
  createdAt: string;
  openRemovals: number;
};

type Choice = { id: string; name: string };
type Choices = { lists: Choice[]; templates?: Choice[]; problem?: string };
type FieldDef = { name: string; label: string; placeholder?: string; type?: string };

const path = (kind: ServiceKind) => `/api/admin/connections/services/${kind}`;

const KEYS: Record<NewsletterKind, { how: string; fields: FieldDef[]; list: string }> = {
  brevo: {
    how: "In Brevo unter „Einstellungen“, „SMTP & API“, „API-Schlüssel“ erstellen Sie einen neuen Schlüssel.",
    fields: [{ name: "key", label: "API-Schlüssel", placeholder: "xkeysib-…", type: "password" }],
    list: "Liste",
  },
  mailchimp: {
    how: "In Mailchimp unter „Profile“, „Extras“, „API keys“ erstellen Sie einen neuen Schlüssel.",
    fields: [{ name: "key", label: "API-Schlüssel", placeholder: "…-us21", type: "password" }],
    list: "Zielgruppe",
  },
  cleverreach: {
    how: "In CleverReach unter „Mein Account“, „Extras“, „REST API“ erstellen Sie eine OAuth-App mit den Rechten „Empfänger“ und „Formulare“.",
    fields: [
      { name: "clientId", label: "Client-ID" },
      { name: "clientSecret", label: "Client-Secret", type: "password" },
    ],
    list: "Anmeldeformular",
  },
};

const IDS: Record<TrackingKind, FieldDef[]> = {
  ga4: [{ name: "id", label: "Mess-ID", placeholder: "G-XXXXXXXXXX" }],
  matomo: [
    { name: "url", label: "Adresse Ihres Matomo", placeholder: "https://statistik.beispiel.de", type: "url" },
    { name: "id", label: "Website-ID", placeholder: "1" },
  ],
  meta: [{ name: "id", label: "Pixel-ID", placeholder: "123456789012345" }],
};

const errorsOf = (err: unknown): Record<string, string> =>
  err instanceof AccessRequestError && err.body.errors && typeof err.body.errors === "object"
    ? (err.body.errors as Record<string, string>)
    : {};

function Entries({ fields, values, errors, onChange }: {
  fields: FieldDef[];
  values: Record<string, string>;
  errors: Record<string, string>;
  onChange: (name: string, value: string) => void;
}) {
  return fields.map((f) => (
    <Field
      key={f.name}
      label={f.label}
      type={f.type ?? "text"}
      className="mt-4 max-w-md first:mt-0"
      value={values[f.name] ?? ""}
      onChange={(e) => onChange(f.name, e.target.value)}
      placeholder={f.placeholder}
      error={errors[f.name] ?? null}
      autoComplete="off"
      spellCheck={false}
    />
  ));
}

export function ServicePanel({ kind, service, privacyText, onChanged }: {
  kind: ServiceKind;
  service: Service | null;
  /** For a restaurant whose privacy notice is its own; ours names the service by itself. */
  privacyText: string | null;
  onChanged: () => Promise<void>;
}) {
  const [ending, setEnding] = useState(false);
  const action = useAccessAction();
  return (
    <InlinePanel title={service ? SERVICE_LABELS[kind] : `${SERVICE_LABELS[kind]} verbinden`} className="mt-3">
      {isNewsletterKind(kind) ? (
        <NewsletterForm kind={kind} service={service} onDone={onChanged} />
      ) : (
        <TrackingForm kind={kind} service={service} onDone={onChanged} />
      )}
      {service && !ending && service.openRemovals > 0 && (
        <p className="mt-3 text-sm text-[var(--color-on-surface)]">
          {service.openRemovals === 1 ? "Eine Abmeldung ist" : `${service.openRemovals} Abmeldungen sind`} dort noch nicht angekommen.
          platzeo versucht es weiter.
        </p>
      )}
      {service && privacyText && (
        <div className="mt-5 max-w-2xl">
          <p className="text-sm font-medium text-[var(--color-on-surface)]">Für Ihre Datenschutzerklärung</p>
          <Muted className="mb-2 mt-1">{privacyText}</Muted>
          <CopyButton value={privacyText} label="Text kopieren" />
        </div>
      )}
      {service &&
        (ending ? (
          <div className="mt-4">
            {service.openRemovals > 0 && (
              <p className="mb-3 max-w-2xl text-sm text-[var(--color-on-surface)]">
                {service.openRemovals === 1 ? "Eine Abmeldung ist" : `${service.openRemovals} Abmeldungen sind`} dort noch nicht
                angekommen. Nehmen Sie diese Gäste in {SERVICE_LABELS[kind]} selbst von der Liste.
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button
                variant="destructive"
                className={FOCUS}
                disabled={action.pending}
                onClick={async () => {
                  if ((await action.run(() => accessRequest(path(kind), { method: "DELETE" }))) !== undefined) await onChanged();
                }}
              >
                Verbindung trennen
              </Button>
              <Button variant="ghost" className={FOCUS} disabled={action.pending} onClick={() => setEnding(false)}>
                Abbrechen
              </Button>
            </div>
            <InlineError message={action.error} className="mt-3" />
          </div>
        ) : (
          <div className="mt-4">
            <TextAction destructive onClick={() => setEnding(true)}>
              Trennen
            </TextAction>
          </div>
        ))}
    </InlinePanel>
  );
}

function TrackingForm({ kind, service, onDone }: { kind: TrackingKind; service: Service | null; onDone: () => Promise<void> }) {
  const [values, setValues] = useState<Record<string, string>>(service?.settings ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const action = useAccessAction();
  return (
    <form
      noValidate
      onSubmit={async (e) => {
        e.preventDefault();
        const checked = trackingSettings(kind, values);
        setErrors(checked.ok ? {} : { [checked.field]: checked.message });
        if (!checked.ok) return;
        const saved = await action.run(async () => {
          try {
            return await accessRequest(path(kind), { method: "PUT", json: { settings: values } });
          } catch (err) {
            const found = errorsOf(err);
            setErrors(found);
            if (Object.keys(found).length > 0) return null;
            throw err;
          }
        });
        if (saved) await onDone();
      }}
    >
      <Entries
        fields={IDS[kind]}
        values={values}
        errors={errors}
        onChange={(name, value) => {
          setValues((v) => ({ ...v, [name]: value }));
          setErrors({});
        }}
      />
      <Muted className="mt-3 max-w-2xl">Gäste werden auf der Buchungsseite zuerst gefragt. Gemessen wird nur, wer zustimmt.</Muted>
      <InlineError message={action.error} className="mt-3" />
      <Button type="submit" className={`mt-4 ${FOCUS}`} disabled={action.pending}>
        {service ? "Speichern" : "Verbinden"}
      </Button>
    </form>
  );
}

function NewsletterForm({ kind, service, onDone }: { kind: NewsletterKind; service: Service | null; onDone: () => Promise<void> }) {
  const { how, fields, list: listLabel } = KEYS[kind];
  const [entering, setEntering] = useState(!service);
  const [values, setValues] = useState<Record<string, string>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [choices, setChoices] = useState<Choices | null>(null);
  const [chosen, setChosen] = useState<Record<string, string>>({});
  const action = useAccessAction();

  /** Runs a request; what is wrong with a field goes to the field. */
  const run = <T,>(request: () => Promise<T>) =>
    action.run(async () => {
      try {
        setErrors({});
        return await request();
      } catch (err) {
        const found = errorsOf(err);
        setErrors(found);
        if (Object.keys(found).length > 0) return null;
        throw err;
      }
    });

  async function loadChoices(credentials: Record<string, string> | undefined) {
    const found = await run(() => accessRequest<Choices>(path(kind), { method: "POST", json: { credentials } }));
    if (!found) return;
    setChoices(found);
    const has = (options: Choice[] | undefined, id: string | undefined) => (options?.some((o) => o.id === id) ? id : undefined);
    setChosen({
      list: has(found.lists, service?.settings.list) ?? found.lists[0]?.id ?? "",
      template: has(found.templates, service?.settings.template) ?? found.templates?.[0]?.id ?? "",
    });
  }

  if (choices) {
    return (
      <form
        noValidate
        onSubmit={async (e) => {
          e.preventDefault();
          if (choices.problem) return loadChoices(entering ? values : undefined);
          const saved = await run(() =>
            accessRequest(path(kind), { method: "PUT", json: { credentials: entering ? values : undefined, settings: chosen } }),
          );
          if (saved) await onDone();
        }}
      >
        {choices.problem ? (
          <p className="max-w-2xl text-sm leading-relaxed text-[var(--color-on-surface)]">{choices.problem}</p>
        ) : (
          <>
            <Menu label={listLabel} options={choices.lists} value={chosen.list} error={errors.list} onChange={(list) => setChosen((c) => ({ ...c, list }))} />
            {choices.templates && (
              <Menu
                label="Bestätigungs-E-Mail"
                options={choices.templates}
                value={chosen.template}
                error={errors.template}
                onChange={(template) => setChosen((c) => ({ ...c, template }))}
              />
            )}
          </>
        )}
        <InlineError message={action.error ?? errors[fields[0].name] ?? null} className="mt-3" />
        <div className="mt-4 flex flex-wrap gap-2">
          <Button type="submit" className={FOCUS} disabled={action.pending}>
            {choices.problem ? "Erneut prüfen" : service ? "Speichern" : "Verbinden"}
          </Button>
          <Button type="button" variant="ghost" className={FOCUS} disabled={action.pending} onClick={() => setChoices(null)}>
            Zurück
          </Button>
        </div>
      </form>
    );
  }

  if (!entering && service) {
    return (
      <>
        <p className="text-sm text-[var(--color-on-surface)]">
          {listLabel}: {service.settings.listName}
        </p>
        {service.lastError && <p className="mt-1 max-w-2xl text-sm text-[var(--color-error)]">{service.lastError}</p>}
        <InlineError message={action.error ?? Object.values(errors)[0] ?? null} className="mt-2" />
        <div className="mt-2 flex flex-wrap items-center gap-x-6">
          <TextAction disabled={action.pending} onClick={() => void loadChoices(undefined)}>
            {listLabel} ändern
          </TextAction>
          <TextAction disabled={action.pending} onClick={() => setEntering(true)}>
            Neuen Schlüssel eingeben
          </TextAction>
          {action.pending && <Loader2 className="h-4 w-4 animate-spin text-[var(--color-outline)]" aria-label="Wird geladen" />}
        </div>
      </>
    );
  }

  return (
    <form
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        void loadChoices(values);
      }}
    >
      <Muted className="mb-4 max-w-2xl">{how}</Muted>
      <Entries
        fields={fields}
        values={values}
        errors={errors}
        onChange={(name, value) => {
          setValues((v) => ({ ...v, [name]: value }));
          setErrors({});
        }}
      />
      <InlineError message={action.error} className="mt-3" />
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="submit" className={FOCUS} disabled={action.pending}>
          Weiter
        </Button>
        {service && (
          <Button type="button" variant="ghost" className={FOCUS} disabled={action.pending} onClick={() => setEntering(false)}>
            Abbrechen
          </Button>
        )}
      </div>
    </form>
  );
}

function Menu({ label, options, value, error, onChange }: {
  label: string;
  options: Choice[];
  value: string;
  error?: string;
  onChange: (id: string) => void;
}) {
  return (
    <label className="mt-4 flex max-w-md flex-col gap-1 text-sm font-medium text-[var(--color-on-surface)] first:mt-0">
      {label}
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="input-underline w-full bg-transparent py-2 text-sm font-normal text-[var(--color-on-surface)] pointer-coarse:min-h-11 pointer-coarse:text-base"
      >
        {options.map((o) => (
          <option key={o.id} value={o.id}>
            {o.name}
          </option>
        ))}
      </select>
      {error && <span className="text-xs font-normal text-[var(--color-error)]">{error}</span>}
    </label>
  );
}
