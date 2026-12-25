"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";

type Scope = "restaurant" | "organisation";

/** The file name the server sent, or a plain fallback. */
function fileNameOf(res: Response): string {
  const header = res.headers.get("Content-Disposition") ?? "";
  return /filename="([^"]+)"/.exec(header)?.[1] ?? "Platzeo-Export.zip";
}

/**
 * Settings tab "Datenexport" (S3PR-05): everything of the restaurant as one
 * ZIP, for the owner. An organisation owner can also take every restaurant
 * of the organisation at once. GET /api/admin/export decides who may.
 */
export function DataExport() {
  const access = useAccess();
  const restaurantName = access.overview.restaurant?.name ?? "dieses Restaurant";
  // The server checks that the organisation is the caller's own.
  const mayExportOrganisation =
    access.canAccount("org.restaurants.read") && (access.overview.restaurant?.hasOrganisation ?? false);
  const [busy, setBusy] = useState<Scope | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);

  async function download(scope: Scope) {
    setBusy(scope);
    setError(null);
    setDone(null);
    try {
      const res = await fetch(`/api/admin/export${scope === "organisation" ? "?scope=organisation" : ""}`, {
        credentials: "include",
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as { error?: string } | null;
        setError(body?.error ?? "Der Export konnte nicht erstellt werden. Bitte versuchen Sie es erneut.");
        return;
      }
      const blob = await res.blob();
      const name = fileNameOf(res);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
      setDone(`${name} wurde heruntergeladen.`);
    } catch {
      setError("Der Server ist nicht erreichbar. Bitte versuchen Sie es erneut.");
    } finally {
      setBusy(null);
    }
  }

  return (
    <section className="max-w-lg space-y-6" data-testid="data-export">
      <div>
        <h3 className="font-display text-base font-semibold text-[var(--color-on-surface)] mb-2">
          Alle Daten exportieren
        </h3>
        <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
          Laden Sie alles, was Platzeo für {restaurantName} speichert, als ZIP-Datei herunter: Einstellungen,
          Tische und Bereiche, Öffnungszeiten, Reservierungen, Gäste, Treuekarten mit ihren Buchungen,
          Veranstaltungen mit Anmeldungen sowie Aktivitäten mit Buchungen. Die Daten liegen als JSON bei,
          Reservierungen und Gäste zusätzlich als CSV für Excel.
        </p>
        <p className="mt-3 text-sm text-[var(--color-on-surface-variant)] leading-relaxed">
          Passwörter, API-Schlüssel und Zugangsdaten sind nicht enthalten. Die Datei enthält
          personenbezogene Daten Ihrer Gäste: Bewahren Sie sie so sicher auf wie Ihre Gästeliste. Jeder
          Export wird im Änderungsprotokoll vermerkt.
        </p>
      </div>

      <div className="flex flex-wrap gap-2">
        <Button onClick={() => void download("restaurant")} disabled={busy !== null} className="max-sm:h-11">
          {busy === "restaurant" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
          Export herunterladen
        </Button>
        {mayExportOrganisation && (
          <Button
            variant="secondary"
            onClick={() => void download("organisation")}
            disabled={busy !== null}
            className="max-sm:h-11"
          >
            {busy === "organisation" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Alle Restaurants der Organisation
          </Button>
        )}
      </div>
      {error && (
        <p role="alert" className="text-sm text-[var(--color-error)]">
          {error}
        </p>
      )}
      {done && (
        <p role="status" className="text-sm text-[var(--color-primary)]">
          {done}
        </p>
      )}
    </section>
  );
}
