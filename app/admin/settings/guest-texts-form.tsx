"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { MessageField } from "@/components/admin/support/parts";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { Button } from "@/components/ui/button";
import { Select } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api, ApiError, type GuestText } from "@/lib/api";
import {
  OWN_TEXT_LANGS,
  OWN_TEXT_MAILS,
  OWN_TEXT_MAX,
  PLACEHOLDERS,
  cleanOwnText,
  ownTextProblem,
  type OwnTextLang,
  type OwnTextMail,
  type OwnTexts,
} from "@/lib/events/mail/guest-texts/rules";
import { useUnsavedChanges } from "@/lib/use-unsaved-changes";
import { ReadOnlyNote, SaveRow, readableError } from "./save-helpers";

type Key = `${OwnTextMail}.${OwnTextLang}`;
const NONE: OwnTexts = { above: "", below: "" };
const FIELDS = [
  { id: "above", label: "Über den Angaben" },
  { id: "below", label: "Unter den Angaben" },
] as const;

const options = <T extends string>(names: Record<T, string>) =>
  Object.entries<string>(names).map(([value, label]) => ({ value, label }));

/** The restaurant's own texts in the mails to guests, next to the mail they end up in. */
export function GuestTextsForm() {
  const canEdit = useAccess().can("settings.profile");
  const save = useAsyncAction();
  const [mail, setMail] = useState<OwnTextMail>("confirmation");
  const [lang, setLang] = useState<OwnTextLang>("de");
  const [saved, setSaved] = useState<Partial<Record<Key, OwnTexts>> | null>(null);
  const [drafts, setDrafts] = useState<Partial<Record<Key, OwnTexts>>>({});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [loadError, setLoadError] = useState<string | null>(null);

  const take = (texts: GuestText[]) => {
    setSaved(Object.fromEntries(texts.map((t) => [`${t.mail}.${t.lang}`, { above: t.above, below: t.below }])));
    setDrafts({});
  };

  useEffect(() => {
    let gone = false;
    api.admin
      .getGuestTexts()
      .then(({ texts }) => !gone && take(texts))
      .catch((err) => !gone && setLoadError(readableError(err, "Die Texte konnten nicht geladen werden.")));
    return () => {
      gone = true;
    };
  }, []);

  const changed = (Object.entries(drafts) as [Key, OwnTexts][]).filter(([key, d]) => {
    const old = saved?.[key] ?? NONE;
    return cleanOwnText(d.above) !== old.above || cleanOwnText(d.below) !== old.below;
  });
  const unsaved = useUnsavedChanges(changed.length > 0);

  if (loadError) return <p className="text-sm text-[var(--color-error)]" role="alert">{loadError}</p>;
  if (!saved) return <Loader2 className="w-5 h-5 animate-spin text-[var(--color-outline)]" aria-label="Lädt" />;

  const key: Key = `${mail}.${lang}`;
  const text = drafts[key] ?? saved[key] ?? NONE;

  function change(part: Partial<OwnTexts>) {
    setDrafts((d) => ({ ...d, [key]: { ...(d[key] ?? saved?.[key] ?? NONE), ...part } }));
    setErrors((e) => Object.fromEntries(Object.entries(e).filter(([k]) => !Object.keys(part).some((f) => k === `${key}.${f}`))));
  }

  /** The first text with a problem is brought to the front. */
  function refuse(found: Record<string, string>) {
    setErrors(found);
    const [m, l] = Object.keys(found)[0].split(".");
    if (Object.hasOwn(OWN_TEXT_MAILS, m)) {
      setMail(m as OwnTextMail);
      setLang(l as OwnTextLang);
    }
    throw new Error("Bitte prüfen Sie den markierten Text.");
  }

  const submit = () =>
    save.run(async () => {
      const found: Record<string, string> = {};
      for (const [k, d] of changed) {
        for (const { id } of FIELDS) {
          const problem = ownTextProblem(cleanOwnText(d[id]));
          if (problem) found[`${k}.${id}`] = problem;
        }
      }
      if (Object.keys(found).length > 0) refuse(found);
      try {
        const { texts } = await api.admin.updateGuestTexts(
          changed.map(([k, d]) => {
            const [m, l] = k.split(".") as [OwnTextMail, OwnTextLang];
            return { mail: m, lang: l, ...d };
          }),
        );
        setErrors({});
        take(texts);
      } catch (err) {
        if (err instanceof ApiError && err.fieldErrors) refuse(err.fieldErrors);
        throw new Error(readableError(err, "Die Texte konnten nicht gespeichert werden."));
      }
    }, "texts");

  return (
    <section>
      <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-4">Eigene Texte</h3>
      <div className="grid gap-x-12 gap-y-8 xl:grid-cols-[minmax(0,32rem)_minmax(0,40rem)]">
        <div className="min-w-0 max-w-lg xl:max-w-none space-y-6">
          {!canEdit && <ReadOnlyNote what="die Texte" />}
          <div className="grid grid-cols-2 gap-4">
            <Select label="E-Mail" value={mail} options={options(OWN_TEXT_MAILS)} onChange={(e) => setMail(e.target.value as OwnTextMail)} />
            <Select label="Sprache" value={lang} options={options(OWN_TEXT_LANGS)} onChange={(e) => setLang(e.target.value as OwnTextLang)} />
          </div>
          {FIELDS.map(({ id, label }) => (
            <OwnTextField
              key={`${key}.${id}`}
              id={`own-text-${id}`}
              label={label}
              lang={lang}
              value={text[id]}
              error={errors[`${key}.${id}`]}
              disabled={!canEdit}
              onChange={(value) => change({ [id]: value })}
            />
          ))}
          <SaveRow
            saved={save.success === "texts"}
            saving={save.pending}
            disabled={!canEdit || changed.length === 0}
            error={save.error}
            onSave={() => void submit()}
          >
            {canEdit && (text.above || text.below) && (
              <Button variant="tertiary" onClick={() => change(NONE)}>
                Zurücksetzen
              </Button>
            )}
          </SaveRow>
        </div>
        <MailPreview mail={mail} lang={lang} above={text.above} below={text.below} canSend={canEdit} />
      </div>

      <Modal open={unsaved.pendingHref !== null} onClose={unsaved.stay} title="Ungespeicherte Änderungen" className="max-w-md">
        <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
          Ihre Texte sind noch nicht gespeichert. Wenn Sie die Seite verlassen, gehen sie verloren.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={unsaved.stay}>Auf der Seite bleiben</Button>
          <Button variant="destructive" onClick={unsaved.leave}>Verwerfen und verlassen</Button>
        </div>
      </Modal>
    </section>
  );
}

function OwnTextField({
  id,
  label,
  lang,
  value,
  error,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  lang: OwnTextLang;
  value: string;
  error?: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  /** Where the cursor goes once the inserted placeholder is in the field. */
  const cursor = useRef<number | null>(null);

  useEffect(() => {
    if (cursor.current === null) return;
    const field = box.current?.querySelector("textarea");
    field?.focus();
    field?.setSelectionRange(cursor.current, cursor.current);
    cursor.current = null;
  }, [value]);

  function insert(token: string) {
    const field = box.current?.querySelector("textarea");
    const from = field?.selectionStart ?? value.length;
    cursor.current = from + token.length;
    onChange(value.slice(0, from) + token + value.slice(field?.selectionEnd ?? from));
  }

  return (
    <div ref={box}>
      <label htmlFor={id} className="text-sm font-medium text-[var(--color-on-surface-variant)]">
        {label}
      </label>
      <div role="group" aria-label={`In den Text einfügen: ${label}`} className="flex flex-wrap items-center gap-x-4 mb-1">
        <span aria-hidden="true" className="text-sm text-[var(--color-on-surface-variant)]">Einfügen:</span>
        {PLACEHOLDERS[lang].map((p) => (
          <button
            key={p.fact}
            type="button"
            title={`${p.token} einfügen`}
            disabled={disabled}
            onClick={() => insert(p.token)}
            className="min-h-8 pointer-coarse:min-h-11 text-sm text-[var(--color-primary)] hover:underline cursor-pointer disabled:opacity-50 disabled:pointer-events-none"
          >
            {p.label}
          </button>
        ))}
      </div>
      <MessageField
        id={id}
        rows={4}
        lang={lang}
        maxLength={OWN_TEXT_MAX}
        value={value}
        error={error}
        disabled={disabled}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );
}

/** The real mail with a made-up guest; follows what is typed. */
function MailPreview({ canSend, ...text }: GuestText & { canSend: boolean }) {
  const [shown, setShown] = useState<{ subject: string; html: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const test = useAsyncAction({ successMs: 6000 });
  const [sentTo, setSentTo] = useState("");
  const { mail, lang, above, below } = text;

  useEffect(() => {
    if (!canSend) return;
    // A placeholder that is not finished yet: the last mail stays.
    if (ownTextProblem(cleanOwnText(above)) || ownTextProblem(cleanOwnText(below))) return;
    let gone = false;
    const timer = window.setTimeout(() => {
      api.admin
        .previewGuestText({ mail, lang, above, below })
        .then((answer) => {
          if (gone) return;
          setShown(answer);
          setError(null);
        })
        .catch((err) => !gone && setError(readableError(err, "Die Vorschau konnte nicht geladen werden.")));
    }, 300);
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [mail, lang, above, below, canSend]);

  if (!canSend) return null;
  return (
    <div className="min-w-0">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 mb-3">
        <p className="text-sm text-[var(--color-on-surface)] min-w-0 break-words">{shown?.subject ?? "\u00a0"}</p>
        <Button
          variant="secondary"
          size="sm"
          disabled={test.pending}
          onClick={() =>
            void test.run(async () => {
              try {
                const answer = await api.admin.previewGuestText({ mail, lang, above, below }, true);
                setSentTo(answer.sentTo ?? "");
              } catch (err) {
                throw new Error(readableError(err, "Der Test konnte nicht gesendet werden."));
              }
            })
          }
        >
          {test.pending ? "Wird gesendet…" : "Test an mich"}
        </Button>
      </div>
      <p role="status" className={test.success ? "text-sm text-[var(--color-on-surface-variant)] mb-3" : "sr-only"}>
        {test.success ? `Gesendet an ${sentTo}` : ""}
      </p>
      {(test.error || error) && (
        <p role="alert" className="text-sm text-[var(--color-error)] mb-3">{test.error ?? error}</p>
      )}
      {/* Without permissions of its own: no scripts, and a click on a link opens nothing. */}
      <iframe
        title="Vorschau der E-Mail"
        sandbox=""
        srcDoc={shown?.html.replace("<head>", '<head><base target="_blank">') ?? ""}
        className="w-full h-[44rem] bg-white rounded-md"
      />
    </div>
  );
}
