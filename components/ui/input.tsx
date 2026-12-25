import { cn } from "@/lib/utils";
import { type InputHTMLAttributes, forwardRef, useId } from "react";

interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  label?: string;
  error?: string;
}

const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, label, error, id, "aria-describedby": describedBy, ...props }, ref) => {
    const inputId = id ?? label?.toLowerCase().replace(/\s+/g, "-");
    const errorId = useId();
    return (
      <div className="flex flex-col gap-1">
        {label && (
          <label
            htmlFor={inputId}
            className="text-sm font-medium text-[var(--color-on-surface-variant)]"
          >
            {label}
          </label>
        )}
        <input
          id={inputId}
          ref={ref}
          aria-invalid={error ? true : undefined}
          aria-describedby={[error && errorId, describedBy].filter(Boolean).join(" ") || undefined}
          className={cn(
            "input-underline w-full py-2 text-sm pointer-coarse:min-h-11 pointer-coarse:text-base text-[var(--color-on-surface)] placeholder:text-[var(--color-outline)] bg-transparent",
            error && "border-b-[var(--color-error)] bg-[var(--color-error-container)]/20 px-2",
            className
          )}
          {...props}
        />
        {error && (
          <p id={errorId} className="text-xs text-[var(--color-error)] mt-0.5">{error}</p>
        )}
      </div>
    );
  }
);
Input.displayName = "Input";

interface SelectProps extends React.SelectHTMLAttributes<HTMLSelectElement> {
  label?: string;
  error?: string;
  options: { value: string; label: string }[];
}

const Select = forwardRef<HTMLSelectElement, SelectProps>(
  ({ className, label, error, id, options, "aria-describedby": describedBy, ...props }, ref) => {
    const inputId = id ?? label?.toLowerCase().replace(/\s+/g, "-");
    const errorId = useId();
    return (
      <div className="flex flex-col gap-1">
        {label && (
          <label
            htmlFor={inputId}
            className="text-sm font-medium text-[var(--color-on-surface-variant)]"
          >
            {label}
          </label>
        )}
        <select
          id={inputId}
          ref={ref}
          aria-invalid={error ? true : undefined}
          aria-describedby={[error && errorId, describedBy].filter(Boolean).join(" ") || undefined}
          className={cn(
            "input-underline w-full py-2 text-sm pointer-coarse:min-h-11 pointer-coarse:text-base text-[var(--color-on-surface)] bg-transparent appearance-none cursor-pointer",
            className
          )}
          {...props}
        >
          {options.map((opt) => (
            <option key={opt.value} value={opt.value}>
              {opt.label}
            </option>
          ))}
        </select>
        {error && (
          <p id={errorId} className="text-xs text-[var(--color-error)] mt-0.5">{error}</p>
        )}
      </div>
    );
  }
);
Select.displayName = "Select";

export { Input, Select };
