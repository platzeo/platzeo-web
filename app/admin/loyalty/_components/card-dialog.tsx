"use client";

import { useEffect, useState } from "react";
import { Copy, Loader2, Printer, Send, ShieldCheck, ShieldOff, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/modal";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import { useAdminStore } from "@/lib/store";
import { dateStrInTz, isDateStr, todayStr, zonedEndOfDay } from "@/lib/dates";
import { isPastExpiry } from "@/lib/loyalty/card-state";
import { CardPanel } from "./card-panel";
import { Field, controlCls, dayLabel } from "./shared";
import { loyaltyError, loyaltyRequest } from "./request";
import type { CardView, LoyaltyAccess } from "./types";

/**
 * Everything about one card of the list: the till actions (CardPanel) and,
 * below them, validity, the internal note, blocking, the card mail and the
 * print view.
 */
export function CardDialog({
  cardId,
  title,
  access,
  onClose,
  onChanged,
}: {
  cardId: string;
  /** The holder's name, shown until the card has loaded. */
  title: string;
  access: LoyaltyAccess;
  onClose: () => void;
  /** Something about the card changed: the list should reload. */
  onChanged: () => void;
}) {
  const [view, setView] = useState<CardView | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    let cancelled = false;
    loyaltyRequest<CardView>(`/api/admin/loyalty/cards/${cardId}`)
      .then((v) => {
        if (!cancelled) setView(v);
      })
      .catch((err) => {
        if (!cancelled) setLoadError(loyaltyError(err));
      });
    return () => {
      cancelled = true;
    };
  }, [cardId]);

  function changed(next: CardView) {
    setView(next);
    onChanged();
  }

  return (
    <Modal open onClose={onClose} title={title} dirty={dirty} className="max-w-xl">
      {loadError ? (
        <p role="alert" className="text-sm text-[var(--color-error)]">
          {loadError}
        </p>
      ) : !view ? (
        <div className="flex justify-center py-10">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-on-surface-variant)]" />
        </div>
      ) : (
        <div className="space-y-8">
          <CardPanel view={view} access={access} onChanged={changed} showName={false} />
          <CardManage view={view} onChanged={changed} onDirty={setDirty} onClose={onClose} />
        </div>
      )}
    </Modal>
  );
}

function CardManage({
  view,
  onChanged,
  onDirty,
  onClose,
}: {
  view: CardView;
  onChanged: (next: CardView) => void;
  onDirty: (dirty: boolean) => void;
  onClose: () => void;
}) {
  const { can } = useAccess();
  const { showNotice } = useAdminStore();
  const { card } = view;
  const savedDay = card.expiresAt ? dateStrInTz(new Date(card.expiresAt)) : "";
  const savedNote = card.adminNotes ?? "";
  const [expiresOn, setExpiresOn] = useState(savedDay);
  const [notes, setNotes] = useState(savedNote);
  const [busy, setBusy] = useState<string | null>(null);
  const [askRemove, setAskRemove] = useState(false);

  const canUpdate = can("loyalty.cards.update");
  const canPrint = can("loyalty.cards.issue") || can("loyalty.export");
  const dirty = expiresOn !== savedDay || notes !== savedNote;
  useEffect(() => {
    onDirty(dirty);
  }, [dirty, onDirty]);

  const dateExpired = isPastExpiry(card.expiresAt);

  async function run(label: string, done: string, call: () => Promise<unknown>, reload = true) {
    setBusy(label);
    try {
      await call();
      if (reload) onChanged(await loyaltyRequest<CardView>(`/api/admin/loyalty/cards/${card.id}`));
      showNotice({ text: done });
      return true;
    } catch (err) {
      showNotice({ tone: "error", text: loyaltyError(err) });
      return false;
    } finally {
      setBusy(null);
    }
  }

  function saveMeta() {
    if (expiresOn && !isDateStr(expiresOn)) {
      showNotice({ tone: "error", text: "Bitte ein gültiges Datum wählen." });
      return;
    }
    return run("meta", "Gespeichert.", () =>
      loyaltyRequest(`/api/admin/loyalty/cards/${card.id}`, {
        method: "PATCH",
        body: {
          // The card is valid up to the end of that day on the restaurant's clock.
          expiresAt: expiresOn ? zonedEndOfDay(expiresOn).toISOString() : null,
          adminNotes: notes.trim() ? notes : null,
        },
      }),
    );
  }

  function setStatus(status: "active" | "blocked") {
    return run(status, status === "blocked" ? "Karte gesperrt." : "Karte freigegeben.", () =>
      loyaltyRequest(`/api/admin/loyalty/cards/${card.id}`, { method: "PATCH", body: { status } }),
    );
  }

  async function copyLink() {
    if (!card.cardUrl) return;
    try {
      await navigator.clipboard.writeText(card.cardUrl);
      showNotice({ text: "Link zur Karte des Gastes kopiert." });
    } catch {
      showNotice({ tone: "error", text: `Kopieren nicht möglich. Der Link lautet: ${card.cardUrl}` });
    }
  }

  async function remove() {
    const ok = await run("remove", "Karte gesperrt und als gelöscht vermerkt.", () =>
      loyaltyRequest(`/api/admin/loyalty/cards/${card.id}`, { method: "DELETE" }),
    );
    if (ok) onClose();
  }

  return (
    <div className="space-y-6">
      <div className="space-y-3">
        <h4 className="text-sm font-semibold">Gültigkeit und Notiz</h4>
        <div className="grid gap-3 sm:grid-cols-[12rem_1fr]">
          <Field label="Gültig bis" hint="Einschließlich dieses Tages. Leer: kein Ablauf.">
            <input
              type="date"
              value={expiresOn}
              min={todayStr()}
              disabled={!canUpdate}
              onChange={(e) => setExpiresOn(e.target.value)}
              className={controlCls}
            />
          </Field>
          <Field label="Interne Notiz" hint="Nur für das Team sichtbar.">
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              rows={2}
              maxLength={2000}
              disabled={!canUpdate}
              className={controlCls}
            />
          </Field>
        </div>
        {canUpdate && (
          <Button onClick={saveMeta} disabled={busy !== null || !dirty}>
            {busy === "meta" && <Loader2 className="w-4 h-4 animate-spin" />}
            Speichern
          </Button>
        )}
      </div>

      <div className="space-y-3">
        <h4 className="text-sm font-semibold">Karte</h4>
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          Ausgegeben am {dayLabel(card.issuedAt)}
          {view.guest.hasAccount ? " · mit einem Gastkonto verknüpft" : ""}
        </p>
        <div className="flex flex-wrap gap-2">
          {canUpdate && (
            <Button
              variant="secondary"
              disabled={busy !== null}
              onClick={() =>
                run(
                  "mail",
                  "E-Mail mit der Karte gesendet.",
                  () => loyaltyRequest(`/api/admin/loyalty/cards/${card.id}/resend-email`, { method: "POST" }),
                  false,
                )
              }
            >
              {busy === "mail" ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
              E-Mail erneut senden
            </Button>
          )}
          {canPrint && (
            <a
              href={`/admin/loyalty/cards/${card.id}/print`}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center justify-center h-10 px-5 text-sm font-medium gap-2 rounded-[6px] bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-highest)]"
            >
              <Printer className="w-4 h-4" /> Drucken
            </a>
          )}
          {card.cardUrl && (
            <Button variant="secondary" onClick={copyLink}>
              <Copy className="w-4 h-4" /> Link für den Gast kopieren
            </Button>
          )}
          {canUpdate &&
            (card.status === "active" ? (
              <Button variant="secondary" onClick={() => setStatus("blocked")} disabled={busy !== null}>
                <ShieldOff className="w-4 h-4" /> Sperren
              </Button>
            ) : (
              <Button
                variant="secondary"
                onClick={() => setStatus("active")}
                disabled={busy !== null || dateExpired}
                title={dateExpired ? "Zuerst ein neues Ablaufdatum speichern" : undefined}
              >
                <ShieldCheck className="w-4 h-4" /> Freigeben
              </Button>
            ))}
        </div>
        {canUpdate && card.status !== "active" && dateExpired && (
          <p className="text-sm text-[var(--color-on-surface-variant)]">
            Das Ablaufdatum liegt in der Vergangenheit. Speichern Sie zuerst ein neues Datum, dann lässt sich die Karte
            freigeben.
          </p>
        )}
      </div>

      {can("loyalty.cards.delete") && (
        <div className="space-y-2">
          {askRemove ? (
            <div className="space-y-2">
              <p className="text-sm">
                Die Karte {card.cardNumber} wird gesperrt und in der Notiz als gelöscht vermerkt. Guthaben und Verlauf
                bleiben gespeichert. Um alle Daten eines Gastes zu entfernen, löschen Sie den Gast unter „Gäste“.
              </p>
              <div className="flex flex-wrap gap-2">
                <Button variant="destructive" onClick={remove} disabled={busy !== null}>
                  {busy === "remove" && <Loader2 className="w-4 h-4 animate-spin" />}
                  Ja, Karte löschen
                </Button>
                <Button variant="ghost" onClick={() => setAskRemove(false)} disabled={busy !== null}>
                  Abbrechen
                </Button>
              </div>
            </div>
          ) : (
            <Button variant="destructive" onClick={() => setAskRemove(true)} disabled={busy !== null}>
              <Trash2 className="w-4 h-4" /> Karte löschen
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
