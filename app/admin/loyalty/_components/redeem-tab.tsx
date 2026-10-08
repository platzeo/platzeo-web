"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";
import { cardProgress } from "@/lib/loyalty/card-state";
import { matchesCard } from "@/lib/loyalty/card-search";
import { CardPanel } from "./card-panel";
import { StatusText, controlCls, num, units } from "./shared";
import { loyaltyError, loyaltyRequest } from "./request";
import type { CardRow, CardView, Program } from "./types";

const MAX_SUGGESTIONS = 8;

/**
 * The till: find a card by its number, by the content of its QR code or by
 * the guest's name, then credit the visit or redeem a reward.
 *
 * A QR code is read with the staff app or a hand scanner (which types the
 * code into the field and sends Enter). The browser itself gets no camera:
 * the site's Permissions-Policy switches it off for every page.
 */
export function RedeemTab({
  cards,
  program,
  initialCode,
  onChanged,
}: {
  cards: CardRow[];
  program: Program;
  /** A card to open right away (the card that was just issued). */
  initialCode?: string | null;
  /** A balance or a status changed: the list should reload. */
  onChanged: () => void;
}) {
  const [query, setQuery] = useState("");
  const [view, setView] = useState<CardView | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const suggestions = useMemo(() => {
    const q = query.trim();
    if (q.length < 2) return [];
    return cards.filter((c) =>
      matchesCard({ cardNumber: c.cardNumber, firstName: c.firstName, lastName: c.lastName }, q),
    );
  }, [cards, query]);

  async function lookup(code: string) {
    setLoading(true);
    setError(null);
    try {
      const found = await loyaltyRequest<CardView>("/api/admin/loyalty/scan", { method: "POST", body: { code } });
      setView(found);
      setQuery("");
    } catch (err) {
      setError(
        err instanceof ApiError && err.status === 404
          ? `Keine Karte gefunden für „${code}“. Bitte Kartennummer oder Namen prüfen.`
          : loyaltyError(err),
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!initialCode) return;
    void (async () => {
      await lookup(initialCode);
    })();
    // Only once, for the code the tab was opened with.
  }, [initialCode]);

  function submit(e: React.FormEvent) {
    e.preventDefault();
    const q = query.trim();
    if (!q) {
      setError("Bitte Kartennummer, QR-Code oder Namen eingeben.");
      return;
    }
    // One name or number that fits exactly one card opens it; everything
    // else is looked up as a card number or the content of a QR code.
    if (suggestions.length === 1) void lookup(suggestions[0].cardNumber);
    else if (suggestions.length > 1) setError("Mehrere Karten passen. Bitte eine aus der Liste wählen.");
    else void lookup(q);
  }

  function another() {
    setView(null);
    setError(null);
    // Ready for the next guest without a tap.
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  if (view) {
    return (
      <div className="space-y-6 max-w-2xl">
        <CardPanel
          view={view}
          access={program.meta.access}
          onChanged={(next) => {
            setView(next);
            onChanged();
          }}
        />
        <Button variant="secondary" onClick={another}>
          Andere Karte
        </Button>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-2xl">
      <form onSubmit={submit} className="space-y-2" role="search">
        <label className="block">
          <span className="block text-sm font-medium mb-1">Kartennummer, QR-Code oder Name</span>
          <span className="flex gap-2">
            <span className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 text-[var(--color-on-surface-variant)] pointer-events-none" />
              <input
                ref={inputRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setError(null);
                }}
                autoComplete="off"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                enterKeyHint="search"
                placeholder={`${program.slug}-0001-…`}
                className={`${controlCls} pl-9 h-12 text-base`}
              />
            </span>
            <Button type="submit" size="lg" disabled={loading}>
              {loading && <Loader2 className="w-4 h-4 animate-spin" />}
              Suchen
            </Button>
          </span>
        </label>
        {error && (
          <p role="alert" className="text-sm text-[var(--color-error)]">
            {error}
          </p>
        )}
        <p className="text-sm text-[var(--color-on-surface-variant)]">
          Die Kartennummer steht auf der Karte des Gastes unter dem QR-Code. Den QR-Code selbst scannen Sie mit der
          Staff App oder einem Handscanner; die Kamera dieses Browsers wird nicht verwendet.
        </p>
      </form>

      {suggestions.length > 0 && (
        <ul
          className="bg-[var(--color-surface-container-lowest)] rounded-xl overflow-hidden"
          data-testid="loyalty-suggestions"
        >
          {suggestions.slice(0, MAX_SUGGESTIONS).map((c) => {
            const progress = cardProgress(c, program);
            return (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => lookup(c.cardNumber)}
                  disabled={loading}
                  className="w-full text-left px-4 py-3 min-h-14 flex flex-wrap items-center gap-x-4 gap-y-1 hover:bg-[var(--color-surface-container-low)]"
                >
                  <span className="flex-1 min-w-[10rem]">
                    <span className="block font-medium break-words [overflow-wrap:anywhere]">
                      {c.firstName} {c.lastName}
                    </span>
                    <span className="block font-mono text-xs text-[var(--color-on-surface-variant)]">
                      {c.cardNumber}
                    </span>
                  </span>
                  <span className="text-sm tabular-nums">
                    {progress.target > 0
                      ? `${num(progress.current)} von ${units(program, progress.target)}`
                      : units(program, progress.current)}
                  </span>
                  <StatusText status={c.effectiveStatus} />
                </button>
              </li>
            );
          })}
          {suggestions.length > MAX_SUGGESTIONS && (
            <li className="px-4 py-3 text-sm text-[var(--color-on-surface-variant)]">
              {num(suggestions.length - MAX_SUGGESTIONS)} weitere Karten passen. Bitte genauer eingeben.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
