"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Download, Loader2, Upload } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { Segmented } from "@/components/admin/calendar-parts";
import { Button } from "@/components/ui/button";
import { api, type DescribedImport, type ImportCheck, type UploadedImport } from "@/lib/api";
import { fieldsOf, IMPORT_FIELDS, type ImportField, type ImportKind, type Mapping } from "@/lib/import/columns";
import { parseDate } from "@/lib/import/values";
import { saveFile } from "@/lib/save-file";
import { cn } from "@/lib/utils";
import { readableError } from "./save-helpers";

type Checked = ImportCheck & { problemCount: number };
type Step =
  | { at: "file" }
  | { at: "columns"; file: UploadedImport; kind: ImportKind; mapping: Mapping }
  | { at: "check"; file: UploadedImport; kind: ImportKind; mapping: Mapping; check: Checked }
  /** `leftOut`: the rows that were not imported, kept here because the file is deleted. */
  | { at: "job"; job: DescribedImport; leftOut: Blob | null };

const number = (n: number) => n.toLocaleString("de-DE");
const day = (iso: string) =>
  new Date(iso).toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Europe/Berlin" });
/** "03/04/2027" as "3. April 2027" or "4. März 2027". */
function writtenOut(text: string, order: "dmy" | "mdy"): string {
  const date = parseDate(text, order)?.date;
  if (!date) return text;
  return new Date(`${date}T12:00:00Z`).toLocaleDateString("de-DE", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
}
const isBusy = (job: DescribedImport) => job.status === "running" || job.status === "undoing";
const HEADING = "font-display text-base font-semibold text-[var(--color-on-surface)]";

/** The figures of an import as [label, value]; zeros only where they answer a question. */
function figures(kind: string, r: Partial<ImportCheck["result"]>): [string, number][] {
  const rows: [string, number | undefined, boolean?][] = [
    ["Neue Gäste", r.guestsCreated, true],
    ["davon vielleicht doppelt", r.possibleDuplicates],
    ["Gäste ergänzt", r.guestsFilled],
    ["Gäste unverändert", r.guestsUnchanged],
    ["Newsletter-Zustimmungen", r.consents],
    ...(kind === "reservations"
      ? ([
          ["Neue Reservierungen", r.reservationsCreated, true],
          ["davon offene Anfragen", r.requests],
          ["davon ohne freien Tisch", r.withoutTable],
          ["Schon vorhanden", r.reservationsExisting],
        ] as [string, number | undefined, boolean?][])
      : []),
  ];
  return rows.filter(([, n, always]) => always || (n ?? 0) > 0).map(([label, n]) => [label, n ?? 0]);
}

function Figures({ rows }: { rows: [string, number][] }) {
  return (
    <dl className="max-w-sm space-y-2 text-sm">
      {rows.map(([label, n]) => (
        <div key={label} className="flex justify-between gap-4">
          <dt className="text-[var(--color-on-surface-variant)]">{label}</dt>
          <dd className="font-medium tabular-nums text-[var(--color-on-surface)]">{number(n)}</dd>
        </div>
      ))}
    </dl>
  );
}

function Rows({ title, rows, total, action }: { title: string; rows: ImportCheck["problems"]; total: number; action?: React.ReactNode }) {
  if (total === 0) return null;
  return (
    <section>
      <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
        <h4 className="text-sm font-semibold text-[var(--color-on-surface)]">
          {title} ({number(total)})
        </h4>
        {action}
      </div>
      <ul className="max-h-72 overflow-y-auto text-sm">
        {rows.map((r) => (
          <li key={r.line} className="grid grid-cols-[4.5rem_minmax(0,1fr)] sm:grid-cols-[4.5rem_minmax(0,1fr)_minmax(0,1fr)] gap-x-3 px-2 py-1.5 even:bg-[var(--color-surface-container-low)]">
            <span className="tabular-nums text-[var(--color-on-surface-variant)]">Zeile {r.line}</span>
            <span className="truncate text-[var(--color-on-surface)]">{r.label || "–"}</span>
            <span className="max-sm:col-start-2 text-[var(--color-on-surface-variant)]">{r.reason}</span>
          </li>
        ))}
        {total > rows.length && <li className="px-2 py-1.5 text-[var(--color-on-surface-variant)]">und {number(total - rows.length)} weitere</li>}
      </ul>
    </section>
  );
}

/**
 * Settings tab "Datenimport": guests and coming reservations from another
 * system. File, columns, check, import; the rules are in lib/import. Without
 * the right to enter reservations it is about guests only.
 */
export function DataImport() {
  const { can } = useAccess();
  const mayReserve = can("reservations.create");
  const mayRun = (kind: string) => kind !== "reservations" || mayReserve;
  const [step, setStep] = useState<Step>({ at: "file" });
  const [past, setPast] = useState<DescribedImport[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const loadPast = useCallback(async () => {
    const rows = await api.admin.listImports();
    setPast(rows);
    return rows;
  }, []);

  // One that is still running is shown again after a reload.
  useEffect(() => {
    loadPast()
      .then((rows) => {
        const running = rows.find(isBusy);
        if (running) setStep({ at: "job", job: running, leftOut: null });
      })
      .catch((err) => setError(readableError(err, "Die bisherigen Importe konnten nicht geladen werden.")));
  }, [loadPast]);

  // The next step begins at its top: on a phone the button that led here is far
  // down, and the question about the dates would stay out of sight above.
  const top = useRef<HTMLElement>(null);
  useEffect(() => {
    if (step.at !== "file" && top.current && top.current.getBoundingClientRect().top < 0) {
      top.current.scrollIntoView({ block: "start" });
    }
  }, [step.at]);

  const watched = step.at === "job" && isBusy(step.job) ? step.job.id : null;
  useEffect(() => {
    if (!watched) return;
    let timer = 0;
    let stopped = false;
    const look = async () => {
      try {
        const job = await api.admin.getImport(watched);
        if (stopped) return;
        setError(null);
        setStep((s) => (s.at === "job" ? { ...s, job } : s));
        if (!isBusy(job)) return void loadPast().catch(() => undefined);
      } catch (err) {
        if (!stopped) setError(readableError(err, "Der Stand des Imports konnte nicht geladen werden."));
      }
      if (!stopped) timer = window.setTimeout(look, 1000);
    };
    timer = window.setTimeout(look, 500);
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, [watched, loadPast]);

  async function run(work: () => Promise<void>, fallback: string) {
    setBusy(true);
    setError(null);
    try {
      await work();
    } catch (err) {
      setError(readableError(err, fallback));
    } finally {
      setBusy(false);
    }
  }

  const upload = (file: File) =>
    run(async () => {
      const uploaded = await api.admin.uploadImport(file);
      const kind = mayRun(uploaded.kind) ? uploaded.kind : "guests";
      setStep({ at: "columns", file: uploaded, kind, mapping: uploaded.mappings[kind] });
    }, "Die Datei konnte nicht hochgeladen werden.");

  const discard = (id: string) => {
    setError(null);
    setStep({ at: "file" });
    // What is left behind is deleted by the server after a day.
    void api.admin.discardImport(id).catch(() => undefined);
  };

  const check = (s: Extract<Step, { at: "columns" | "check" }>, dateOrder?: "dmy" | "mdy") =>
    run(async () => {
      const found = await api.admin.checkImport(s.file.id, s.kind, s.mapping, dateOrder);
      setStep({ at: "check", file: s.file, kind: s.kind, mapping: s.mapping, check: found });
    }, "Die Datei konnte nicht geprüft werden.");

  const start = (s: Extract<Step, { at: "check" }>) =>
    run(async () => {
      const leftOut = s.check.problemCount > 0 ? (await api.admin.getImportProblems(s.file.id)).blob : null;
      const job = await api.admin.startImport(s.file.id);
      setStep({ at: "job", job, leftOut });
    }, "Der Import konnte nicht gestartet werden.");

  const again = (id: string, action: "startImport" | "undoImport") =>
    run(async () => {
      setAsking(null);
      const job = await api.admin[action](id);
      setStep({ at: "job", job, leftOut: null });
    }, "Das hat nicht geklappt.");

  const undo = (job: DescribedImport) =>
    job.undoUntil &&
    mayRun(job.kind) &&
    (asking === job.id ? (
      <span className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="destructive" disabled={busy} onClick={() => void again(job.id, "undoImport")}>
          Import rückgängig machen
        </Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(null)}>
          Abbrechen
        </Button>
      </span>
    ) : (
      <Button size="sm" variant="tertiary" className="-ml-3" disabled={busy} onClick={() => setAsking(job.id)}>
        Rückgängig machen (bis {day(job.undoUntil)})
      </Button>
    ));

  const alert = error && (
    <p role="alert" className="text-sm text-[var(--color-error)]">
      {error}
    </p>
  );

  if (step.at === "columns") {
    const { file, kind, mapping } = step;
    return (
      <section ref={top} className="max-w-3xl space-y-6 max-md:scroll-mt-32" data-testid="data-import">
        <div>
          <h3 className={cn(HEADING, "break-words")}>{file.fileName}</h3>
          <p className="mt-1 text-sm text-[var(--color-on-surface-variant)]">
            {number(file.rows)} {file.rows === 1 ? "Zeile" : "Zeilen"}
            {file.preset === "resmio" ? ", Format von resmio" : ""}
          </p>
        </div>
        {mayReserve && (
          <Segmented
            label="Inhalt der Datei"
            options={[
              { value: "guests", label: "Gäste" },
              { value: "reservations", label: "Reservierungen" },
            ]}
            value={kind}
            onChange={(next) => setStep({ ...step, kind: next, mapping: file.mappings[next] })}
          />
        )}
        <ul>
          {file.columns.map((column, i) => (
            <li
              key={i}
              className="grid grid-cols-1 sm:grid-cols-2 items-center gap-x-6 gap-y-1 px-2 py-2 even:bg-[var(--color-surface-container-low)]"
            >
              <label htmlFor={`column-${i}`} className="min-w-0">
                <span className="block truncate text-sm font-medium text-[var(--color-on-surface)]">{column.name || `Spalte ${i + 1}`}</span>
                <span className="block truncate text-xs text-[var(--color-on-surface-variant)]">{column.sample || "leer"}</span>
              </label>
              <select
                id={`column-${i}`}
                value={mapping[i] ?? ""}
                onChange={(e) =>
                  setStep({ ...step, mapping: mapping.map((f, at) => (at === i ? ((e.target.value || null) as ImportField | null) : f)) })
                }
                className={cn(
                  "h-9 pointer-coarse:h-11 w-full min-w-0 rounded-md bg-[var(--color-surface-container)] px-3 text-sm pointer-coarse:text-base cursor-pointer",
                  mapping[i] ? "text-[var(--color-on-surface)]" : "text-[var(--color-on-surface-variant)]",
                )}
              >
                <option value="">Nicht übernehmen</option>
                {fieldsOf(kind).map((field) => (
                  <option key={field} value={field}>
                    {IMPORT_FIELDS[field]}
                  </option>
                ))}
              </select>
            </li>
          ))}
        </ul>
        {alert}
        <div className="flex flex-wrap gap-2">
          <Button disabled={busy} onClick={() => void check(step)}>
            {busy && <Loader2 className="w-4 h-4 animate-spin" />}
            Prüfen
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => discard(file.id)}>
            Andere Datei
          </Button>
        </div>
      </section>
    );
  }

  if (step.at === "check") {
    const { check: c, kind, file } = step;
    const nothing = c.result.guestsCreated + c.result.guestsFilled + c.result.reservationsCreated === 0;
    const left: [string, number][] = (
      [
        ["Vergangene Reservierungen", c.past],
        ["Stornierte und abgeschlossene", c.ended],
        ["Newsletter ohne Datum der Zustimmung", c.consentWithoutDate],
      ] as [string, number][]
    ).filter(([, n]) => n > 0);
    return (
      <section ref={top} className="max-w-3xl space-y-8 max-md:scroll-mt-32" data-testid="data-import">
        {c.openDate && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <p className="text-sm text-[var(--color-on-surface)]">
              {c.openDate} ist der
            </p>
            <Segmented
              label={`${c.openDate} ist der`}
              options={(["dmy", "mdy"] as const).map((order) => ({ value: order, label: writtenOut(c.openDate!, order) }))}
              value={c.dateOrder}
              onChange={(order) => !busy && void check(step, order)}
            />
          </div>
        )}
        <div className="space-y-4">
          <h3 className={HEADING}>Das wird importiert</h3>
          <Figures rows={figures(kind, c.result)} />
        </div>
        {left.length > 0 && (
          <div className="space-y-4">
            <h4 className="text-sm font-semibold text-[var(--color-on-surface)]">Nicht übernommen</h4>
            <Figures rows={left} />
          </div>
        )}
        <Rows
          title="Zeilen mit Fehlern"
          rows={c.problems}
          total={c.problemCount}
          action={
            <Button
              size="sm"
              variant="tertiary"
              disabled={busy}
              onClick={() =>
                void run(async () => {
                  const f = await api.admin.getImportProblems(file.id);
                  saveFile(f.blob, f.filename ?? "Nicht-importiert.csv");
                }, "Die Datei konnte nicht erstellt werden.")
              }
            >
              <Download className="w-4 h-4" aria-hidden />
              Herunterladen
            </Button>
          }
        />
        <Rows title="Ohne freien Tisch" rows={c.withoutTable} total={c.result.withoutTable} />
        <Rows title="Vielleicht doppelt" rows={c.possibleDuplicates} total={c.result.possibleDuplicates} />
        {alert}
        <div className="space-y-3">
          {!nothing && <p className="text-sm text-[var(--color-on-surface-variant)]">Ihre Gäste bekommen keine E-Mail.</p>}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || nothing} onClick={() => void start(step)}>
              {busy && <Loader2 className="w-4 h-4 animate-spin" />}
              Importieren
            </Button>
            <Button variant="ghost" disabled={busy} onClick={() => setStep({ at: "columns", file, kind, mapping: step.mapping })}>
              Zurück
            </Button>
          </div>
        </div>
      </section>
    );
  }

  if (step.at === "job") {
    const { job, leftOut } = step;
    const share = job.total > 0 ? Math.min(100, Math.round((job.done / job.total) * 100)) : 0;
    const kept = (job.result.keptGuests ?? 0) + (job.result.keptReservations ?? 0);
    return (
      <section ref={top} className="max-w-3xl space-y-6 max-md:scroll-mt-32" data-testid="data-import" data-status={job.status}>
        {isBusy(job) ? (
          <>
            <h3 className={HEADING}>{job.status === "running" ? "Import läuft" : "Import wird rückgängig gemacht"}</h3>
            <div className="max-w-sm">
              <div
                role="progressbar"
                aria-valuenow={share}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Fortschritt"
                className="h-2 overflow-hidden rounded-full bg-[var(--color-surface-container-high)]"
              >
                <div className="h-full bg-[var(--color-primary)]" style={{ width: `${share}%` }} />
              </div>
              <p className="mt-2 text-sm tabular-nums text-[var(--color-on-surface-variant)]">
                {number(job.done)} von {number(job.total)}
              </p>
            </div>
          </>
        ) : job.status === "undone" ? (
          <>
            <h3 className={HEADING}>Import rückgängig gemacht</h3>
            {kept > 0 && (
              <p className="max-w-lg text-sm text-[var(--color-on-surface-variant)]">
                {number(job.result.keptReservations ?? 0)} Reservierungen und {number(job.result.keptGuests ?? 0)} Gäste
                wurden seitdem geändert und bleiben erhalten.
              </p>
            )}
          </>
        ) : (
          <>
            <h3 className={HEADING}>{job.status === "failed" ? "Der Import wurde unterbrochen" : "Import abgeschlossen"}</h3>
            {job.status === "failed" && (
              <p className="text-sm text-[var(--color-on-surface-variant)]">
                {number(job.done)} von {number(job.total)} Zeilen sind importiert.
              </p>
            )}
            <Figures rows={figures(job.kind, job.result)} />
          </>
        )}
        {alert}
        {!isBusy(job) && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
            {job.status === "failed" && mayRun(job.kind) && (
              <Button disabled={busy} onClick={() => void again(job.id, "startImport")}>
                Fortsetzen
              </Button>
            )}
            {leftOut && (
              <Button variant="secondary" onClick={() => saveFile(leftOut, "Nicht-importiert.csv")}>
                <Download className="w-4 h-4" aria-hidden />
                Zeilen mit Fehlern
              </Button>
            )}
            <Button
              variant={job.status === "failed" || leftOut ? "ghost" : "secondary"}
              onClick={() => {
                setError(null);
                setStep({ at: "file" });
              }}
            >
              Fertig
            </Button>
            {undo(job)}
          </div>
        )}
      </section>
    );
  }

  return (
    <section ref={top} className="max-w-3xl space-y-10 max-md:scroll-mt-32" data-testid="data-import">
      <div className="space-y-4">
        <h3 className={HEADING}>{mayReserve ? "Gäste und Reservierungen importieren" : "Gäste importieren"}</h3>
        <p className="max-w-lg text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
          Eine Excel-Datei (.xlsx) oder CSV aus Ihrem bisherigen System oder eine eigene Liste.
        </p>
        <input
          ref={input}
          type="file"
          accept=".csv,.xlsx,.txt,.tsv,text/csv"
          className="sr-only"
          tabIndex={-1}
          aria-label="Datei"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (file) void upload(file);
          }}
        />
        <Button disabled={busy} onClick={() => input.current?.click()} className="max-sm:h-11">
          {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
          Datei auswählen
        </Button>
        {alert}
      </div>
      {past.length > 0 && (
        <div className="space-y-4">
          <h3 className={HEADING}>Letzte Importe</h3>
          <ul className="space-y-5">
            {past.map((job) => (
              <li key={job.id}>
                <p className="text-sm font-medium text-[var(--color-on-surface)] break-words">{job.fileName}</p>
                <p className="text-sm text-[var(--color-on-surface-variant)]">
                  {job.finishedAt ? `${day(job.finishedAt)}, ` : ""}
                  {job.status === "undone"
                    ? "rückgängig gemacht"
                    : [
                        `${number(job.result.guestsCreated ?? 0)} neue Gäste`,
                        job.kind === "reservations" ? `${number(job.result.reservationsCreated ?? 0)} Reservierungen` : "",
                        job.status === "failed" ? "unterbrochen" : "",
                      ]
                        .filter(Boolean)
                        .join(", ")}
                </p>
                {undo(job)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
