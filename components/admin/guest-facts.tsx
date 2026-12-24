"use client";

/**
 * Who is coming: what the restaurant knows about the guest of a reservation.
 * Only what is there is shown. The server sends these fields to roles with
 * `guests.read` and to nobody else (lib/guests/shown.ts).
 */
import { Star, UserX, WheatOff, type LucideIcon } from "lucide-react";
import { germanDate } from "@/components/admin/reservation-format";
import { useAdminStore } from "@/lib/store";
import type { Guest } from "@/lib/types";
import { cn } from "@/lib/utils";

type Known = Partial<Pick<Guest, "vip" | "allergies" | "noShowCount" | "visits" | "lastVisit" | "notes" | "sameNumberAs">>;

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const visitsLabel = (n: number) => plural(n, "Besuch", "Besuche");
export const noShowsLabel = (n: number) => plural(n, "No-Show", "No-Shows");

type Sign = { key: string; icon: LucideIcon; text: string; alert?: boolean };

/** The signs that matter at the door: VIP, allergies, somebody who often did not come. */
function signsOf(guest: Known | null | undefined, warnAfter: number): Sign[] {
  if (!guest) return [];
  const allergies = guest.allergies?.trim();
  const noShows = guest.noShowCount ?? 0;
  return [
    ...(guest.vip ? [{ key: "vip", icon: Star, text: "VIP" }] : []),
    ...(allergies ? [{ key: "allergies", icon: WheatOff, text: `Allergien: ${allergies}`, alert: true }] : []),
    ...(noShows >= warnAfter ? [{ key: "no-shows", icon: UserX, text: noShowsLabel(noShows), alert: true }] : []),
    ...(guest.sameNumberAs
      ? [
          {
            key: "same-number",
            icon: UserX,
            text: `Gleiche Nummer wie ${guest.sameNumberAs.name} (${noShowsLabel(guest.sameNumberAs.noShowCount)})`,
            alert: true,
          },
        ]
      : []),
  ];
}

/** From how many no-shows on staff are warned; the setting of the restaurant. */
export function useNoShowWarnAfter(): number {
  return useAdminStore().restaurant?.noShowWarnAfter ?? 2;
}

/** The signs as icons, for a calendar entry. */
export function GuestSigns({ guest, className }: { guest: Known | null | undefined; className?: string }) {
  const signs = signsOf(guest, useNoShowWarnAfter());
  if (signs.length === 0) return null;
  return (
    <span className={cn("inline-flex items-center gap-1 flex-shrink-0", className)}>
      {signs.map(({ key, icon: Icon, text, alert }) => (
        <span key={key} title={text}>
          <Icon
            aria-label={text}
            className={cn("w-3 h-3", alert ? "text-[var(--color-error)]" : "text-[var(--color-primary)]")}
          />
        </span>
      ))}
    </span>
  );
}

/** The same in words, for the label of an entry that only shows icons. */
export function guestSignsText(guest: Known | null | undefined, warnAfter: number): string {
  return signsOf(guest, warnAfter)
    .map((s) => s.text)
    .join(", ");
}

/**
 * One line of what is known, for a row of a list, the drawer and the form.
 * `full` adds the last visit and the whole note.
 */
export function GuestFacts({ guest, full, className }: { guest: Known | null | undefined; full?: boolean; className?: string }) {
  const warnAfter = useNoShowWarnAfter();
  const signs = signsOf(guest, warnAfter);
  const visits = guest?.visits ?? 0;
  const noShows = guest?.noShowCount ?? 0;
  const note = guest?.notes?.trim();
  const quiet = [
    visits > 0 ? visitsLabel(visits) : "",
    full && guest?.lastVisit ? `zuletzt ${germanDate(guest.lastVisit)}` : "",
    full && noShows > 0 && noShows < warnAfter ? noShowsLabel(noShows) : "",
  ].filter(Boolean);
  if (signs.length + quiet.length === 0 && !note) return null;
  return (
    <span className={cn("block text-xs text-[var(--color-on-surface-variant)]", className)}>
      <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5 min-w-0">
        {signs.map(({ key, icon: Icon, text, alert }) => (
          <span
            key={key}
            className={cn(
              "inline-flex items-start gap-1 font-medium min-w-0",
              alert ? "text-[var(--color-error)]" : "text-[var(--color-primary)]",
            )}
          >
            <Icon aria-hidden className="w-3 h-3 mt-0.5 flex-shrink-0" />
            <span className="min-w-0 break-words">{text}</span>
          </span>
        ))}
        {quiet.length > 0 && <span>{quiet.join(", ")}</span>}
        {note && !full && <span className="truncate min-w-0 max-w-full">{note}</span>}
      </span>
      {note && full && <span className="block mt-1 whitespace-pre-line break-words">{note}</span>}
    </span>
  );
}
