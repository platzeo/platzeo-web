"use client";

// "Eigene Domain" of the booking page settings: the name, the one DNS entry
// it needs and how far it is (lib/custom-domain).

import { useEffect, useRef, useState, type FormEvent } from "react";
import { ClipboardCheck, Copy, ExternalLink, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { api, ApiError } from "@/lib/api";
import type { CustomDomainAnswer } from "@/lib/custom-domain/view";
import { ownNameOrigin } from "@/lib/restaurant-url";
import { cn } from "@/lib/utils";

type Domain = NonNullable<CustomDomainAnswer["domain"]>;
type Tone = "ok" | "busy" | "wrong";

const LINK = "text-[var(--color-primary)] underline underline-offset-2";
const POLL_MS = 10_000;

const settled = (domain: Domain | null | undefined) => !domain || (domain.state === "active" && !domain.trouble);

function when(iso: string, options: Intl.DateTimeFormatOptions): string {
  return new Date(iso).toLocaleString("de-DE", { timeZone: "Europe/Berlin", ...options });
}
const CLOCK = { hour: "2-digit", minute: "2-digit" } as const;
const DAY_AND_CLOCK = { weekday: "long", ...CLOCK } as const;
const DATE = { day: "numeric", month: "long", year: "numeric" } as const;

const CAA_HELP =
  "Ein CAA-Eintrag Ihrer Domain lässt Let’s Encrypt nicht zu. Legen Sie bei Ihrem Domain-Anbieter einen weiteren CAA-Eintrag mit dem Wert 0 issue \"letsencrypt.org\" an.";
const CERTIFICATE_HELP = "Wir versuchen es weiter. Hilft das nicht, schreiben Sie bitte an support@platzeo.de.";

/** What the restaurant reads: the state, and what to do about it. */
function statusOf(d: Domain): { tone: Tone; title: string; text: string | null } {
  if (d.trouble?.kind === "silent") {
    return {
      tone: "wrong",
      title: "Die DNS-Server Ihrer Domain antworten nicht",
      text: `Seit ${when(d.trouble.at, DAY_AND_CLOCK)} Uhr. Neue Links führen solange zur Adresse bei Platzeo. Fragen Sie bitte bei Ihrem Domain-Anbieter nach.`,
    };
  }
  if (d.trouble?.kind === "certificate" || d.trouble?.kind === "expired") {
    const date = when(d.trouble.at, DATE);
    return {
      tone: "wrong",
      title: d.trouble.kind === "expired" ? "Das Zertifikat ist abgelaufen" : "Das Zertifikat lässt sich nicht erneuern",
      text: `${d.trouble.kind === "expired" ? `Es galt bis zum ${date}.` : `Es gilt noch bis zum ${date}.`} Neue Links führen solange zur Adresse bei Platzeo. ${d.problem === "caa" ? CAA_HELP : CERTIFICATE_HELP}`,
    };
  }
  if (d.trouble) {
    return {
      tone: "wrong",
      title: "Der DNS-Eintrag zeigt nicht mehr zu Platzeo",
      text: `${d.detail ? `Er führt zurzeit zu ${d.detail}. ` : ""}Setzen Sie ihn bitte wieder so, wie er hier steht. Sonst wird die Domain am ${when(d.trouble.at, DAY_AND_CLOCK)} Uhr abgeschaltet.`,
    };
  }
  if (d.state === "active") return { tone: "ok", title: "Aktiv", text: null };
  if (d.state === "certificate") {
    if (d.problem === "caa") {
      return {
        tone: "wrong",
        title: "Ihre Domain erlaubt das Zertifikat nicht",
        text: CAA_HELP,
      };
    }
    if (d.problem === "certificate") {
      return {
        tone: "wrong",
        title: "Das Zertifikat ließ sich noch nicht erstellen",
        text: "Wir versuchen es weiter, Sie müssen nichts tun. Ist die Domain morgen noch nicht aktiv, schreiben Sie bitte an support@platzeo.de.",
      };
    }
    return { tone: "busy", title: "Zertifikat wird erstellt", text: "Das dauert ein paar Minuten." };
  }
  if (d.problem === "elsewhere") {
    return {
      tone: "wrong",
      title: "Der DNS-Eintrag zeigt woandershin",
      text: `Er führt zurzeit zu ${d.detail}. Ändern Sie ihn bitte so, wie er hier steht.`,
    };
  }
  if (d.problem === "mixed") {
    return {
      tone: "wrong",
      title: "Es gibt einen DNS-Eintrag zu viel",
      text: `Der Name führt auch zu ${d.detail}. Löschen Sie bitte diesen Eintrag.`,
    };
  }
  if (d.problem === "txt") {
    return {
      tone: "wrong",
      title: "Der TXT-Eintrag fehlt noch",
      text: "Ihre Domain führte schon zu Platzeo, bevor Sie sie eingetragen haben. Mit dem TXT-Eintrag zeigen Sie, dass sie Ihnen gehört.",
    };
  }
  if (d.records.length > 1) {
    return {
      tone: "busy",
      title: "Wartet auf die DNS-Einträge",
      text: "Legen Sie sie bei dem Anbieter an, bei dem Ihre Domain liegt. Den Rest erledigen wir.",
    };
  }
  return {
    tone: "busy",
    title: "Wartet auf den DNS-Eintrag",
    text: "Legen Sie ihn bei dem Anbieter an, bei dem Ihre Domain liegt. Den Rest erledigen wir.",
  };
}

function CopyValue({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);
  useEffect(() => () => window.clearTimeout(timer.current ?? undefined), []);
  return (
    <div className="flex items-center gap-3">
      <dt className="w-12 flex-shrink-0 text-sm text-[var(--color-on-surface-variant)]">{label}</dt>
      <dd className="min-w-0 flex-1 font-mono text-sm text-[var(--color-on-surface)] [overflow-wrap:anywhere]">{value}</dd>
      <Button
        size="sm"
        variant="tertiary"
        className="flex-shrink-0 pointer-coarse:min-w-11"
        aria-label={copied ? `${label} kopiert` : `${label} kopieren`}
        onClick={() => {
          void navigator.clipboard.writeText(value);
          setCopied(true);
          timer.current = window.setTimeout(() => setCopied(false), 2000);
        }}
      >
        {copied ? <ClipboardCheck className="h-4 w-4" /> : <Copy className="h-4 w-4" />}
      </Button>
    </div>
  );
}

function DnsEntry({ domain }: { domain: Domain }) {
  return (
    <div className="space-y-6" data-testid="dns-entry">
      {domain.records.map((record) => (
        <dl key={record.type + record.value} className="space-y-1">
          <div className="flex items-center gap-3 min-h-8">
            <dt className="w-12 flex-shrink-0 text-sm text-[var(--color-on-surface-variant)]">Typ</dt>
            <dd className="font-mono text-sm text-[var(--color-on-surface)]">{record.type}</dd>
          </div>
          <CopyValue label="Name" value={record.name} />
          <CopyValue label={record.type === "TXT" ? "Wert" : "Ziel"} value={record.value} />
        </dl>
      ))}
    </div>
  );
}

export function CustomDomainSettings({
  answer,
  onChange,
  canEdit,
  remove,
  platzeoHost,
}: {
  answer: CustomDomainAnswer | null;
  onChange: (answer: CustomDomainAnswer) => void;
  canEdit: boolean;
  /** How this person may take the domain away, or null. Also for an archived restaurant. */
  remove: (() => Promise<CustomDomainAnswer>) | null;
  /** alte-muehle.platzeo.de */
  platzeoHost: string;
}) {
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string>();
  const [confirmRemove, setConfirmRemove] = useState(false);
  const action = useAsyncAction();
  const domain = answer?.domain ?? null;
  const waiting = !settled(domain);

  // The server checks by itself; this only shows what it found.
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      api.admin.getCustomDomain().then(onChange, () => undefined);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [waiting, onChange]);

  function submit(e: FormEvent) {
    e.preventDefault();
    setNameError(undefined);
    void action.run(async () => {
      try {
        onChange(await api.admin.setCustomDomain(name));
        setName("");
      } catch (err) {
        const own = err instanceof ApiError ? err.fieldErrors?.name : undefined;
        if (!own) throw err;
        setNameError(own);
      }
    }, null);
  }

  const heading = (
    <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] max-md:sr-only">Eigene Domain</h3>
  );

  if (!answer) {
    return (
      <section className="max-w-lg space-y-6">
        {heading}
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          Die Domain konnte nicht geladen werden. Bitte laden Sie die Seite neu.
        </p>
      </section>
    );
  }

  const removeButton = domain && remove && (
    <Button variant={waiting ? "ghost" : "secondary"} onClick={() => setConfirmRemove(true)} disabled={action.pending}>
      Domain entfernen
    </Button>
  );
  const status = domain && statusOf(domain);

  return (
    <section className="max-w-lg space-y-6">
      {heading}

      {!domain && (
        <form onSubmit={submit} className="space-y-4" noValidate>
          <Input
            id="custom-domain"
            label="Name der Buchungsseite"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              setNameError(undefined);
            }}
            placeholder="reservierung.ihr-restaurant.de"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            inputMode="url"
            disabled={!canEdit}
            error={nameError}
          />
          <Button type="submit" disabled={!canEdit || action.pending || !name.trim()}>
            {action.pending ? "Wird geprüft…" : "Domain hinzufügen"}
          </Button>
        </form>
      )}

      {domain && status && (
        <>
          <div>
            {domain.state === "active" ? (
              <a
                href={ownNameOrigin(domain.host)}
                target="_blank"
                rel="noopener noreferrer"
                className={cn(LINK, "inline-flex items-center gap-1.5 text-base font-medium [overflow-wrap:anywhere] pointer-coarse:min-h-11")}
              >
                {domain.name}
                <ExternalLink className="h-4 w-4 flex-shrink-0" />
              </a>
            ) : (
              <p className="text-base font-medium text-[var(--color-on-surface)] [overflow-wrap:anywhere]">{domain.name}</p>
            )}
            <div role="status" data-testid="domain-status">
              <p className="mt-2 flex items-center gap-2 text-sm font-medium text-[var(--color-on-surface)]">
                {status.tone === "busy" ? (
                  <Loader2 className="h-4 w-4 flex-shrink-0 animate-spin text-[var(--color-outline)]" aria-hidden="true" />
                ) : (
                  <span
                    aria-hidden="true"
                    className={cn(
                      "h-2 w-2 flex-shrink-0 rounded-full",
                      status.tone === "ok" ? "bg-[var(--color-status-confirmed)]" : "bg-[var(--color-error)]",
                    )}
                  />
                )}
                {status.title}
              </p>
              {status.text && (
                <p className="mt-1 text-sm leading-relaxed text-[var(--color-on-surface-variant)] [overflow-wrap:anywhere]">
                  {status.text}
                </p>
              )}
            </div>
          </div>

          {(domain.state === "waiting" || domain.trouble?.kind === "lost") && <DnsEntry domain={domain} />}

          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            {waiting && canEdit && (
              <Button
                variant="secondary"
                disabled={action.pending}
                onClick={() => void action.run(async () => onChange(await api.admin.checkCustomDomain()), null)}
              >
                {action.pending ? "Wird geprüft…" : "Erneut prüfen"}
              </Button>
            )}
            {removeButton}
            {waiting && domain.checkedAt && (
              <p className="basis-full text-xs text-[var(--color-on-surface-variant)]">
                Zuletzt geprüft um {when(domain.checkedAt, CLOCK)} Uhr
              </p>
            )}
          </div>
        </>
      )}

      {action.error && (
        <p className="text-sm text-[var(--color-error)]" role="alert">
          {action.error}
        </p>
      )}

      {domain && remove && (
        <RemoveDomainDialog
          open={confirmRemove}
          domain={domain}
          platzeoHost={platzeoHost}
          onClose={() => setConfirmRemove(false)}
          onConfirm={() => void action.run(async () => onChange(await remove()), null)}
        />
      )}
    </section>
  );
}

/** The question before a domain is taken away, here and on the platform's page. */
export function RemoveDomainDialog({
  open,
  domain,
  platzeoHost,
  onClose,
  onConfirm,
}: {
  open: boolean;
  domain: Pick<Domain, "name" | "state">;
  platzeoHost: string;
  onClose: () => void;
  onConfirm: () => void;
}) {
  return (
    <Modal open={open} onClose={onClose} title="Domain entfernen?" className="max-w-md">
      <p className="text-sm leading-relaxed text-[var(--color-on-surface)]">
        Gäste finden die Buchungsseite dann unter {platzeoHost}.
        {domain.state === "active" &&
          ` Links zu ${domain.name} aus früheren E-Mails führen dorthin, solange der DNS-Eintrag bestehen bleibt.`}
      </p>
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button variant="secondary" onClick={onClose}>
          Abbrechen
        </Button>
        <Button
          variant="destructive"
          onClick={() => {
            onClose();
            onConfirm();
          }}
        >
          Entfernen
        </Button>
      </div>
    </Modal>
  );
}
