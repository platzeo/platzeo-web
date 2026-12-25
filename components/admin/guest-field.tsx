"use client";

/**
 * The one field "Gast" of the phone form: finds known guests by name, number
 * or address while somebody types. The first match is marked, Enter takes it;
 * the last row keeps what was typed as a new guest.
 */
import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { UserPlus, X } from "lucide-react";
import { Input } from "@/components/ui/input";
import { GuestFacts, GuestSigns, visitsLabel } from "@/components/admin/guest-facts";
import { useAccess } from "@/components/access-provider";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api, type FoundGuest } from "@/lib/api";
import { cn } from "@/lib/utils";

const fullName = (g: Pick<FoundGuest, "firstName" | "lastName">) => `${g.firstName} ${g.lastName}`.trim() || "Gast";

export function GuestField({
  id,
  inputRef,
  text,
  onText,
  picked,
  onPick,
  error,
}: {
  id: string;
  inputRef: RefObject<HTMLInputElement | null>;
  text: string;
  onText: (text: string) => void;
  picked: FoundGuest | null;
  onPick: (guest: FoundGuest | null) => void;
  error?: string;
}) {
  const { can } = useAccess();
  const canSearch = can("guests.read");
  const listId = useId();
  /** The answer to one text; `error`: it did not come. */
  const [found, setFound] = useState<{ for: string; guests: FoundGuest[]; error?: string }>({ for: "", guests: [] });
  const [attempt, setAttempt] = useState(0);
  const [closed, setClosed] = useState(false);
  const [marked, setMarked] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const query = text.trim();
  const searches = canSearch && !picked && query.length >= 2;

  // Picking a guest puts another field in the place of this one, and taking
  // the guest back does it again: the focus goes with it.
  const refocus = useRef(false);
  useEffect(() => {
    if (!refocus.current) return;
    refocus.current = false;
    inputRef.current?.focus();
  }, [picked, inputRef]);

  function choose(guest: FoundGuest | null) {
    refocus.current = true;
    onPick(guest);
    if (!guest) onText("");
    setClosed(guest !== null);
  }

  // Enter came before the answer: it waits for the answer to this very text,
  // as long as the field has the focus.
  const waitsFor = useRef<string | null>(null);
  const pick = useRef<(guest: FoundGuest) => void>(() => {});
  useEffect(() => {
    pick.current = choose;
  });

  useEffect(() => {
    waitsFor.current = null;
    if (!searches) return;
    let cancelled = false;
    const timer = window.setTimeout(() => {
      api.admin
        .findGuests(query)
        .then(
          (guests) => ({ for: query, guests, error: undefined }),
          (err: unknown) => ({ for: query, guests: [], error: adminErrorMessage(err, "Die Gäste konnten nicht durchsucht werden.") }),
        )
        .then((answer) => {
          if (cancelled) return;
          setFound(answer);
          setMarked(0);
          const waited = waitsFor.current === query && document.activeElement === inputRef.current;
          waitsFor.current = null;
          if (waited && answer.guests.length > 0) pick.current(answer.guests[0]);
        });
    }, 120);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [searches, query, attempt, inputRef]);

  // Only the answer to what stands in the field counts.
  const answered = searches && found.for === query;
  const guests = answered ? found.guests : [];
  const searchError = answered ? found.error : undefined;
  const open = !closed && guests.length > 0;
  // While the next answer is on its way the form keeps its height.
  const holdRows = searches && !answered && !closed && found.guests.length > 0 ? found.guests.length + 1 : 0;
  const optionId = (i: number) => `${listId}-${i}`;
  useEffect(() => {
    if (open) listRef.current?.children[marked]?.scrollIntoView({ block: "nearest" });
  }, [open, marked]);

  function take(i: number) {
    if (i < guests.length) choose(guests[i]);
    else setClosed(true);
  }

  if (picked) {
    return (
      <div>
        <div className="flex items-end gap-2">
          <div className="flex-1 min-w-0">
            <Input
              ref={inputRef}
              id={id}
              label="Gast"
              readOnly
              value={[fullName(picked), picked.phone || picked.email].filter(Boolean).join(", ")}
              onKeyDown={(e) => {
                // Typing on starts a new search.
                if (e.key === "Backspace" || e.key === "Delete") {
                  e.preventDefault();
                  choose(null);
                }
              }}
              className="min-h-11 text-base pointer-fine:text-sm font-medium"
            />
          </div>
          <button
            type="button"
            aria-label="Anderer Gast"
            title="Anderer Gast"
            onClick={() => choose(null)}
            className="w-11 h-11 flex-shrink-0 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <GuestFacts guest={picked} full className="mt-2" />
      </div>
    );
  }

  return (
    <div>
      <Input
        ref={inputRef}
        id={id}
        label="Gast"
        role={canSearch ? "combobox" : undefined}
        aria-expanded={canSearch ? open : undefined}
        aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? optionId(marked) : undefined}
        aria-autocomplete={canSearch ? "list" : undefined}
        aria-invalid={error ? true : undefined}
        autoComplete="off"
        placeholder={canSearch ? "Name oder Telefonnummer" : "Name und Telefonnummer"}
        value={text}
        error={error}
        onChange={(e) => {
          setClosed(false);
          onText(e.target.value);
        }}
        onBlur={() => {
          waitsFor.current = null;
          setClosed(true);
        }}
        onKeyDown={(e) => {
          if (e.key === "Enter" && searches && !answered && !closed) {
            e.preventDefault();
            waitsFor.current = query;
            return;
          }
          if (!open) return;
          const rows = guests.length + 1;
          if (e.key === "ArrowDown") setMarked((marked + 1) % rows);
          else if (e.key === "ArrowUp") setMarked((marked + rows - 1) % rows);
          else if (e.key === "Enter") take(marked);
          else if (e.key === "Escape") {
            e.stopPropagation();
            setClosed(true);
          } else return;
          e.preventDefault();
        }}
        className="min-h-11 text-base pointer-fine:text-sm"
      />
      {holdRows > 0 && <div aria-hidden style={{ height: `${Math.min(holdRows * 48 + 4, 292)}px` }} />}
      {searchError && (
        <p role="alert" className="mt-1.5 flex flex-wrap items-center gap-x-3 text-sm text-[var(--color-error)]">
          {searchError}
          <button
            type="button"
            onClick={() => {
              setFound({ for: "", guests: [] });
              setAttempt((n) => n + 1);
              setClosed(false);
              inputRef.current?.focus();
            }}
            className="min-h-11 pointer-fine:min-h-0 font-medium underline underline-offset-2"
          >
            Erneut suchen
          </button>
        </p>
      )}
      {open && (
        <ul
          ref={listRef}
          id={listId}
          role="listbox"
          aria-label="Bekannte Gäste"
          className="mt-1 max-h-72 overflow-y-auto"
        >
          {[...guests, null].map((guest, i) => (
            <li
              key={guest?.id ?? "new"}
              id={optionId(i)}
              role="option"
              aria-selected={i === marked}
              // The field keeps the focus; a blur would close the list first.
              onMouseDown={(e) => e.preventDefault()}
              onMouseMove={() => setMarked(i)}
              onClick={() => take(i)}
              className={cn(
                "flex items-center gap-3 min-h-11 px-3 py-1.5 cursor-pointer text-sm text-[var(--color-on-surface)]",
                i === marked && "bg-[var(--color-surface-container)]",
              )}
            >
              {guest ? (
                <>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5 font-medium">
                      <span className="truncate">{fullName(guest)}</span>
                      <GuestSigns guest={guest} />
                    </span>
                    <span className="block truncate text-xs text-[var(--color-on-surface-variant)]">
                      {guest.phone || guest.email}
                    </span>
                  </span>
                  {guest.visits > 0 && (
                    <span className="text-xs text-[var(--color-on-surface-variant)] whitespace-nowrap">
                      {visitsLabel(guest.visits)}
                    </span>
                  )}
                </>
              ) : (
                <>
                  <UserPlus className="w-4 h-4 text-[var(--color-on-surface-variant)] flex-shrink-0" aria-hidden />
                  <span className="truncate">Neuer Gast „{query}“</span>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
