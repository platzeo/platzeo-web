"use client";

import { useState } from "react";
import { Download, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Modal } from "@/components/ui/modal";
import { api } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { saveFile } from "@/lib/save-file";

/** The reservations of a period as CSV, with the filters the list has set. */
export function ExportReservations({
  day,
  status,
  statusLabel,
  search,
}: {
  day: string;
  status: string | null;
  statusLabel: string | null;
  search: string;
}) {
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(day);
  const [to, setTo] = useState(day);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const filters = [statusLabel && `Status ${statusLabel}`, search && `Suche „${search}“`].filter(Boolean).join(", ");

  async function run() {
    setBusy(true);
    setError(null);
    try {
      const file = await api.admin.exportReservations({ from, to, status, q: search });
      saveFile(file.blob, file.filename ?? "Reservierungen.csv");
      setOpen(false);
    } catch (err) {
      setError(adminErrorMessage(err, "Der Export konnte nicht erstellt werden."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <Button
        size="sm"
        variant="tertiary"
        className="pointer-coarse:min-w-11"
        onClick={() => {
          setFrom(day);
          setTo(day);
          setError(null);
          setOpen(true);
        }}
      >
        <Download className="w-4 h-4" aria-hidden />
        <span className="max-sm:sr-only">Exportieren</span>
      </Button>
      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Reservierungen exportieren"
        className="max-w-md"
        error={error}
        footer={
          <Button className="w-full h-11" disabled={busy || !from || !to} onClick={() => void run()}>
            {busy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            Als CSV-Datei
          </Button>
        }
      >
        <div className="grid grid-cols-2 gap-4">
          <Input label="Von" id="export-from" type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} />
          <Input label="Bis" id="export-to" type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} />
        </div>
        {filters && <p className="mt-4 text-sm text-[var(--color-on-surface-variant)]">Gefiltert nach {filters}</p>}
      </Modal>
    </>
  );
}
