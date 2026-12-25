import { cn } from "@/lib/utils";
import { type ButtonHTMLAttributes, forwardRef } from "react";

export type ButtonVariant = "primary" | "secondary" | "tertiary" | "ghost" | "destructive";
export type ButtonSize = "sm" | "md" | "lg";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}

const VARIANTS: Record<ButtonVariant, string> = {
  primary: "gradient-primary text-[var(--color-on-primary)]",
  secondary:
    "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-highest)]",
  // On booking pages the accent (`--color-primary-text`) is the primary colour
  // made readable on the page; elsewhere it is unset.
  tertiary:
    "bg-transparent text-[var(--color-primary-text,var(--color-primary))] hover:bg-[var(--color-surface-container-low)] active:bg-[var(--color-surface-container)]",
  ghost:
    "bg-transparent text-[var(--color-on-surface-variant)] hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)]",
  destructive: "bg-[var(--color-error-container)] text-[var(--color-on-error-container)] hover:opacity-90",
};

// A finger needs 44 px; with a mouse the buttons stay compact.
const SIZES: Record<ButtonSize, string> = {
  sm: "h-8 px-3 text-sm gap-1.5",
  md: "h-10 px-5 text-sm gap-2",
  lg: "h-12 px-7 text-base gap-2.5",
};

/** The look of a button, for a link that is one. */
export function buttonClass(variant: ButtonVariant = "primary", size: ButtonSize = "md", className?: string): string {
  return cn(
    "inline-flex items-center justify-center font-medium rounded-[6px] cursor-pointer transition-colors duration-150",
    "pointer-coarse:min-h-11 pointer-coarse:text-base disabled:opacity-50 disabled:pointer-events-none",
    SIZES[size],
    VARIANTS[variant],
    className,
  );
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(({ className, variant, size, children, ...props }, ref) => (
  <button ref={ref} className={buttonClass(variant, size, className)} {...props}>
    {children}
  </button>
));
Button.displayName = "Button";

export { Button };
