"use client";

import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { api, type DuplicateGuest } from "@/lib/api";
import { adminErrorMessage } from "@/lib/admin-errors";
import { cn } from "@/lib/utils";

const nameOf = (g: DuplicateGuest) => `${g.firstName} ${g.lastName}`.trim();
const reservationsOf = (n: number) => (n === 1 ? "1 Reservierung" : `${n} Reservierungen`);

/**
 * Who may be the same person a second time, in the profile of a guest. Both
 * records stand next to each other; the chosen one stays and takes over the
 * other. `self` is the guest whose profile is open.
 */
export function Duplicates({ self, onMerged }: { self: DuplicateGuest; onMerged: (keptId: string, goneId: string) => void }) {
  const [found, setFound] = useState<DuplicateGuest[]>([]);
  const [other, setOther] = useState<DuplicateGuest | null>(null);
  const [keep, setKeep] = useState(self.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.admin
      .getGuestDuplicates(self.id)
      .then((rows) => !cancelled && setFound(rows))
      // A suggestion that does not load is no reason to disturb.
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [self.id]);

  async function merge() {
    if (!other) return;
    const gone = keep === self.id ? other.id : self.id;
    setBusy(true);
    setError(null);
    try {
      await api.admin.mergeGuests(keep, gone);
      setOther(null);
      onMerged(keep, gone);
    } catch (err) {
      setError(adminErrorMessage(err, "Die Gäste konnten nicht zusammengeführt werden."));
    } finally {
      setBusy(false);
    }
  }

  if (found.length === 0) return null;
  const rows: [string, (g: DuplicateGuest) => string][] = [
    ["E-Mail", (g) => g.email],
    ["Telefon", (g) => g.phone],
    ["Notizen", (g) => g.notes],
    ["Reservierungen", (g) => String(g.reservationCount)],
    ["No-Shows", (g) => String(g.noShowCount)],
    ["Treuekarte", (g) => (g.hasCard ? "Ja" : "")],
  ];
  return (
    <section data-testid="duplicates">
      <h3 className="text-sm font-semibold text-[var(--color-on-surface)] mb-3">Mögliche Duplikate</h3>
      <ul className="space-y-3">
        {found.map((g) => (
          <li key={g.id} className="flex items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="text-sm font-medium text-[var(--color-on-surface)] break-words">{nameOf(g)}</p>
              <p className="text-xs text-[var(--color-on-surface-variant)] break-words">
                {[g.email || g.phone, reservationsOf(g.reservationCount)].filter(Boolean).join(", ")}
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              onClick={() => {
                setKeep(self.id);
                setError(null);
                setOther(g);
              }}
            >
              Vergleichen
            </Button>
          </li>
        ))}
      </ul>

      {/* Out of the drawer: its slide animation would keep the dialog inside it. */}
      {other &&
        createPortal(
          <Modal
            open
            onClose={() => !busy && setOther(null)}
            title="Gäste zusammenführen"
            className="max-w-2xl"
            error={error}
            footer={
              <Button className="w-full h-11" disabled={busy} onClick={() => void merge()}>
                {busy && <Loader2 className="w-4 h-4 animate-spin" />}
                Zusammenführen
              </Button>
            }
          >
            <div role="radiogroup" aria-label="Dieses Profil behalten" className="grid grid-cols-2 gap-x-6">
              {[self, other].map((g) => (
                <div key={g.id} className="min-w-0">
                  <label className="flex min-h-11 items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="keep-guest"
                      checked={keep === g.id}
                      onChange={() => setKeep(g.id)}
                      className="w-4 h-4 flex-shrink-0 accent-[var(--color-primary)]"
                    />
                    <span className="min-w-0 text-sm font-semibold text-[var(--color-on-surface)] break-words">{nameOf(g)}</span>
                  </label>
                  <dl className={cn("mt-2 space-y-3", keep !== g.id && "opacity-70")}>
                    {rows.map(([label, value]) => (
                      <div key={label}>
                        <dt className="text-xs font-semibold text-[var(--color-on-surface-variant)]">{label}</dt>
                        <dd className="text-sm text-[var(--color-on-surface)] break-words whitespace-pre-line">{value(g) || "–"}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </div>
            <p className="mt-6 text-sm text-[var(--color-on-surface-variant)]">
              Das gewählte Profil bleibt und übernimmt Reservierungen, Treuekarte, Notizen und No-Shows des anderen. Das
              lässt sich nicht rückgängig machen.
            </p>
          </Modal>,
          document.body,
        )}
    </section>
  );
}
