"use client";

import { Bell, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAdminStore } from "@/lib/store";
import { formatDate } from "@/lib/utils";

interface AdminHeaderProps {
  title: string;
  subtitle?: string;
  action?: React.ReactNode;
}

export function AdminHeader({ title, subtitle, action }: AdminHeaderProps) {
  const today = new Date();

  return (
    <header className="flex items-center justify-between px-8 py-5 bg-[var(--color-surface-container-lowest)] border-b border-[var(--color-surface-container)]">
      <div>
        <h1 className="font-display text-xl font-semibold text-[var(--color-on-surface)] leading-tight">
          {title}
        </h1>
        {subtitle ? (
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-0.5">{subtitle}</p>
        ) : (
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-0.5">
            {formatDate(today)}
          </p>
        )}
      </div>
      <div className="flex items-center gap-3">
        {action}
        <button className="relative w-9 h-9 rounded-md flex items-center justify-center text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] transition-colors">
          <Bell className="w-4 h-4" />
          <span className="absolute top-1.5 right-1.5 w-1.5 h-1.5 rounded-full bg-[var(--color-error)]" />
        </button>
      </div>
    </header>
  );
}

export function QuickAddButton({ label = "Reservierung" }: { label?: string }) {
  const { openNewReservation } = useAdminStore();
  return (
    <Button size="sm" variant="primary" onClick={openNewReservation}>
      <Plus className="w-3.5 h-3.5" />
      {label}
    </Button>
  );
}
