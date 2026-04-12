import { cn } from "@/lib/utils";

interface BadgeProps {
  children: React.ReactNode;
  variant?: "default" | "primary" | "tertiary" | "muted";
  className?: string;
}

export function Badge({ children, variant = "default", className }: BadgeProps) {
  return (
    <span
      className={cn(
        "inline-flex items-center px-2 py-0.5 text-xs font-bold uppercase tracking-[0.05em] rounded-sm",
        variant === "default"  && "bg-[var(--color-surface-container)] text-[var(--color-on-surface-variant)]",
        variant === "primary"  && "bg-[var(--color-primary)]/10 text-[var(--color-primary)]",
        variant === "tertiary" && "bg-[var(--color-tertiary-container)] text-[var(--color-tertiary)]",
        variant === "muted"    && "bg-[var(--color-surface-container-low)] text-[var(--color-outline)]",
        className
      )}
    >
      {children}
    </span>
  );
}
