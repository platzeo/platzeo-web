import { cn } from "@/lib/utils";
import { type ButtonHTMLAttributes, forwardRef } from "react";

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: "primary" | "secondary" | "tertiary" | "ghost" | "destructive";
  size?: "sm" | "md" | "lg";
}

const Button = forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = "primary", size = "md", children, ...props }, ref) => {
    return (
      <button
        ref={ref}
        className={cn(
          // Base
          "inline-flex items-center justify-center font-[var(--font-sans)] font-medium transition-all duration-150 focus-visible:outline-none disabled:opacity-50 disabled:pointer-events-none cursor-pointer",
          // Rounding
          "rounded-[6px]",
          // Size. A finger needs 44 px; with a mouse the buttons stay compact.
          "pointer-coarse:min-h-11 pointer-coarse:text-base",
          size === "sm" && "h-8 px-3 text-sm gap-1.5",
          size === "md" && "h-10 px-5 text-sm gap-2",
          size === "lg" && "h-12 px-7 text-base gap-2.5",
          // Variants
          variant === "primary" && [
            "gradient-primary text-[var(--color-on-primary)]",
            "hover:opacity-90 active:opacity-80",
          ],
          variant === "secondary" && [
            "bg-[var(--color-surface-container-high)] text-[var(--color-on-surface)]",
            "hover:bg-[var(--color-surface-container-highest)] active:opacity-80",
          ],
          variant === "tertiary" && [
            // On booking pages the accent (`--color-primary-text`) is the
            // primary colour made readable on the page; elsewhere it is unset.
            "bg-transparent text-[var(--color-primary-text,var(--color-primary))]",
            "hover:bg-[var(--color-surface-container-low)] active:bg-[var(--color-surface-container)]",
          ],
          variant === "ghost" && [
            "bg-transparent text-[var(--color-on-surface-variant)]",
            "hover:bg-[var(--color-surface-container-low)] hover:text-[var(--color-on-surface)]",
          ],
          variant === "destructive" && [
            "bg-[var(--color-error-container)] text-[var(--color-on-error-container)]",
            "hover:opacity-90",
          ],
          className
        )}
        {...props}
      >
        {children}
      </button>
    );
  }
);
Button.displayName = "Button";

export { Button };
