"use client";

/**
 * The question a dialog asks before it throws away unsaved input (see
 * useDialog). Sits at the top of the panel instead of opening a second
 * dialog on top of the first.
 */
export function DiscardBar({
  onKeep,
  onDiscard,
}: {
  onKeep: () => void;
  onDiscard: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-label="Ungespeicherte Eingaben"
      className="sticky top-0 z-20 flex flex-wrap items-center justify-between gap-3 px-6 py-3 bg-[var(--color-error-container)] text-[var(--color-on-error-container)]"
    >
      <p className="text-sm font-medium">Ihre Eingaben sind noch nicht gespeichert. Verwerfen?</p>
      <div className="flex gap-2">
        <button
          type="button"
          autoFocus
          onClick={onKeep}
          className="h-11 px-4 rounded-md text-sm font-medium bg-[var(--color-surface-container-lowest)] text-[var(--color-on-surface)]"
        >
          Weiter bearbeiten
        </button>
        <button
          type="button"
          onClick={onDiscard}
          className="h-11 px-4 rounded-md text-sm font-medium underline underline-offset-2"
        >
          Verwerfen
        </button>
      </div>
    </div>
  );
}
