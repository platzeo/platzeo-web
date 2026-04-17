import Link from "next/link";

export const metadata = {
  title: "Seite nicht gefunden - platzeo.de",
};

export default function NotFound() {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center bg-[var(--color-surface)] px-6 text-center">
      <p className="text-xs font-bold uppercase tracking-[0.08em] text-[var(--color-primary)] mb-4">
        404
      </p>
      <h1 className="font-display text-3xl md:text-4xl font-bold text-[var(--color-on-surface)] mb-3">
        Diese Seite gibt es nicht
      </h1>
      <p className="text-[var(--color-on-surface-variant)] max-w-md mb-8 leading-relaxed">
        Die Adresse existiert nicht oder das Restaurant ist auf platzeo.de nicht
        verfügbar. Vielleicht ist ein Tippfehler in der URL.
      </p>
      <Link
        href="https://platzeo.de/"
        className="inline-flex items-center gap-2 px-5 py-2.5 rounded-md bg-[var(--color-primary)] text-[var(--color-on-primary)] text-sm font-medium hover:opacity-90 transition-opacity"
      >
        Zur Startseite
      </Link>
    </div>
  );
}
