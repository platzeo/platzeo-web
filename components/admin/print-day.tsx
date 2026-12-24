"use client";

import { Printer } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { cn } from "@/lib/utils";

/** Opens the day sheet to print. Hidden for roles that may not see it. */
export function PrintDay({ date, className }: { date: string; className?: string }) {
  const { can } = useAccess();
  if (!can("reservations.read_all") || !can("guests.read")) return null;
  return (
    <a
      href={`/admin/reservations/print?date=${date}`}
      target="_blank"
      rel="noopener"
      className={cn(
        "inline-flex h-8 pointer-coarse:h-11 pointer-coarse:min-w-11 items-center justify-center gap-1.5 rounded-[6px] px-3 text-sm pointer-coarse:text-base font-medium text-[var(--color-primary)] hover:bg-[var(--color-surface-container-low)] transition-colors",
        className,
      )}
    >
      <Printer className="w-4 h-4" aria-hidden />
      <span className="max-sm:sr-only">Tagesplan drucken</span>
    </a>
  );
}
