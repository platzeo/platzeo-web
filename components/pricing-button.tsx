"use client";

import { useState } from "react";

export function PricingButton({
  plan,
  highlighted,
  children,
}: {
  plan: string;
  highlighted: boolean;
  children: React.ReactNode;
}) {
  const [loading, setLoading] = useState(false);

  async function handleClick() {
    if (plan === "kette") {
      window.location.href =
        "mailto:kontakt@platzeo.de?subject=Kette-Plan Anfrage";
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/billing/checkout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ plan }),
      });

      if (res.status === 401) {
        // Not logged in - redirect to login with return URL
        window.location.href = `/login?callbackUrl=${encodeURIComponent(`/admin/settings?upgrade=${plan}`)}`;
        return;
      }

      const data = await res.json();
      if (data.url) {
        window.location.href = data.url;
      } else {
        alert(data.error || "Fehler beim Erstellen der Checkout-Sitzung");
      }
    } catch {
      alert("Ein Fehler ist aufgetreten. Bitte versuche es erneut.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <button
      onClick={handleClick}
      disabled={loading}
      className={`w-full h-11 rounded-md text-sm font-medium transition-colors ${
        highlighted
          ? "bg-white text-[var(--color-primary)] hover:bg-white/90"
          : "bg-[var(--color-surface-container)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container-high)]"
      } disabled:opacity-60`}
    >
      {loading ? "Wird geladen..." : children}
    </button>
  );
}
