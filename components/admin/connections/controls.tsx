"use client";

const row =
  "flex min-h-9 cursor-pointer items-center gap-2.5 text-sm text-[var(--color-on-surface)] pointer-coarse:min-h-11 pointer-coarse:text-base";
const box = "h-4 w-4 flex-shrink-0 accent-[var(--color-primary)]";

export function RadioRow({ label, ...input }: { label: string; name: string; checked: boolean; onChange: () => void }) {
  return (
    <label className={row}>
      <input type="radio" className={box} {...input} />
      {label}
    </label>
  );
}

export function CheckRow({ label, checked, onChange }: { label: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={row}>
      <input type="checkbox" className={box} checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {label}
    </label>
  );
}
