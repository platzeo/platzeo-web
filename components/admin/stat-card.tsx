import { cn } from "@/lib/utils";
import type { LucideIcon } from "lucide-react";

interface StatCardProps {
  label: string;
  value: string | number;
  sub?: string;
  icon: LucideIcon;
  accent?: "primary" | "tertiary" | "warning" | "error";
}

const accentStyles = {
  primary:  "bg-[var(--color-primary)]/8 text-[var(--color-primary)]",
  tertiary: "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]",
  warning:  "bg-[#fff8e1] text-[var(--color-status-pending)]",
  error:    "bg-[var(--color-error-container)] text-[var(--color-error)]",
};

export function StatCard({ label, value, sub, icon: Icon, accent = "primary" }: StatCardProps) {
  return (
    <div className="bg-[var(--color-surface-container-lowest)] rounded-lg p-5 flex items-start gap-4" style={{ boxShadow: "var(--shadow-ambient)" }}>
      <div className={cn("w-10 h-10 rounded-md flex items-center justify-center flex-shrink-0", accentStyles[accent])}>
        <Icon className="w-5 h-5" />
      </div>
      <div className="flex-1 min-w-0">
        <p className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)]">
          {label}
        </p>
        <p className="font-display text-2xl font-semibold text-[var(--color-on-surface)] mt-1 leading-none">
          {value}
        </p>
        {sub && (
          <p className="text-xs text-[var(--color-on-surface-variant)] mt-1">{sub}</p>
        )}
      </div>
    </div>
  );
}
