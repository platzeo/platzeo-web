"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2, Search } from "lucide-react";
import { Button } from "@/components/ui/button";
import { ApiError } from "@/lib/api";
import { cardProgress } from "@/lib/loyalty/card-state";
import { CardPanel } from "./card-panel";
import { StatusText, controlCls, num, units, unitsDative } from "./shared";
import { cardListUrl, loyaltyError, loyaltyRequest } from "./request";
import type { CardList, CardRow, CardView, Program } from "./types";

const MAX_SUGGESTIONS = 8;

/** The cards whose number or holder matches what is typed, and how many there are. */
interface Suggestions {
  /** The text they were looked up for. */
  q: string;
  cards: CardRow[];
  total: number;
}

/** Number and name only, like the list under the field shows them. */
async function findByNumberOrName(q: string): Promise<Suggestions> {
  const page = await loyaltyRequest<CardList>(
    cardListUrl({ limit: MAX_SUGGESTIONS, q, fields: "name", sort: "name" }),
  );
  return { q, cards: page.cards, total: page.total };
}

/**
 * The till: find a card by its number, by the content of its QR code or by
 * the guest's name, then credit the visit or redeem a reward.
 *
 * A QR code is read with the staff app or a hand scanner (which types the
 * code into the field and sends Enter). The browser itself gets no camera:
 * the site's Permissions-Policy switches it off for every page.
 *
 * The names under the field come from the server (the card list with
 * `fields=name`), a moment after typing pauses: the page does not hold the
 * cards of the programme.
 */
export function RedeemTab({
  program,
  initialCode,
  onChanged,
}: {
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

  const [suggestions, setSuggestions] = useState<Suggestions | null>(null);
  const suggestSeq = useRef(0);

  const typed = query.trim();
  useEffect(() => {
    const seq = ++suggestSeq.current;
    if (typed.length < 2) {
      setSuggestions(null);
      return;
    }
    const timer = window.setTimeout(() => {
      findByNumberOrName(typed)
        .then((found) => {
          if (seq === suggestSeq.current) setSuggestions(found);
        })
        // Without the list the field still finds a card by its number.
        .catch(() => {});
    }, 250);
    return () => window.clearTimeout(timer);
  }, [typed]);

  const notFound = (code: string) => `Keine Karte gefunden für „${code}“. Bitte Kartennummer oder Namen prüfen.`;

  /** Opens the card with this number or QR content. Answers whether there is one. */
  async function lookup(code: string, quietWhenMissing = false): Promise<"found" | "missing" | "failed"> {
    setLoading(true);
    setError(null);
    try {
      const found = await loyaltyRequest<CardView>("/api/admin/loyalty/scan", { method: "POST", body: { code } });
      // Whatever was typed belongs to the card that is open now.
      suggestSeq.current += 1;
      setSuggestions(null);
      setView(found);
      setQuery("");
      return "found";
    } catch (err) {
      const missing = err instanceof ApiError && err.status === 404;
      if (!(missing && quietWhenMissing)) setError(missing ? notFound(code) : loyaltyError(err));
      return missing ? "missing" : "failed";
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    if (!initialCode) return;
    void (async () => {
      await lookup(initialCode);
    })();
    // Only once, for the code the tab was opened with; `lookup` is a new
    // function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialCode]);

  const SEVERAL = "Mehrere Karten passen. Bitte eine aus der Liste wählen.";

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const q = typed;
    if (!q) {
      setError("Bitte Kartennummer, QR-Code oder Namen eingeben.");
      return;
    }
    // One name or number that fits exactly one card opens it.
    const known = suggestions?.q === q ? suggestions : null;
    if (known?.total === 1) {
      void lookup(known.cards[0].cardNumber);
      return;
    }
    if (known && known.total > 1) {
      setError(SEVERAL);
      return;
    }
    // Everything else is a card number or the content of a QR code. A hand
    // scanner sends Enter before the list for its text can be there, so the
    // exact match comes first and the names only when there is none.
    const outcome = await lookup(q, !known);
    if (outcome !== "missing" || known) return;
    try {
      const seq = ++suggestSeq.current;
      const found = await findByNumberOrName(q);
      if (seq !== suggestSeq.current) return;
      setSuggestions(found);
      if (found.total === 1) void lookup(found.cards[0].cardNumber);
      else setError(found.total > 1 ? SEVERAL : notFound(q));
    } catch (err) {
      setError(loyaltyError(err));
    }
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

      {suggestions && suggestions.cards.length > 0 && (
        <ul
          className="bg-[var(--color-surface-container-lowest)] rounded-xl overflow-hidden"
          data-testid="loyalty-suggestions"
        >
          {suggestions.cards.map((c) => {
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
                      ? `${num(progress.current)} von ${unitsDative(program, progress.target)}`
                      : units(program, progress.current)}
                  </span>
                  <StatusText status={c.effectiveStatus} />
                </button>
              </li>
            );
          })}
          {suggestions.total > suggestions.cards.length && (
            <li className="px-4 py-3 text-sm text-[var(--color-on-surface-variant)]">
              {suggestions.total - suggestions.cards.length === 1
                ? "1 weitere Karte passt."
                : `${num(suggestions.total - suggestions.cards.length)} weitere Karten passen.`}{" "}
              Bitte genauer eingeben.
            </li>
          )}
        </ul>
      )}
    </div>
  );
}
