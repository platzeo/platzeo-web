"use client";

import { useState, useEffect, Suspense } from "react";
import { useSearchParams } from "next/navigation";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Loader2 } from "lucide-react";
import Link from "next/link";

export default function InvitePage() {
  return (
    <Suspense
      fallback={
        <div className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
          <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
        </div>
      }
    >
      <InvitePageInner />
    </Suspense>
  );
}

/**
 * Why a link shows no form (the `state` of GET /api/auth/accept-invite), plus
 * "error" when the check itself failed. Each one says what to do next: an
 * owner who signed up alone has no administrator to ask.
 */
type LinkState = "active" | "replaced" | "expired" | "invalid" | "missing" | "error";

const LINK_SCREENS: Record<LinkState, { title: string; body: string; first: "login" | "forgot" | "reload" }> = {
  active: {
    title: "Ihr Konto ist bereits aktiv",
    body: "Mit diesem Link wurde das Passwort schon festgelegt. Melden Sie sich mit Ihrer E-Mail-Adresse und Ihrem Passwort an.",
    first: "login",
  },
  replaced: {
    title: "Dieser Link wurde ersetzt",
    body: "Sie haben inzwischen eine neuere Einladung erhalten. Bitte verwenden Sie den Link aus der neuesten E-Mail. Wenn Sie sie nicht finden, fordern Sie über „Passwort vergessen“ einen neuen Link an.",
    first: "forgot",
  },
  expired: {
    title: "Dieser Link ist abgelaufen",
    body: "Fordern Sie über „Passwort vergessen“ einen neuen Link an. Damit legen Sie Ihr Passwort fest, und Ihr Konto ist aktiv.",
    first: "forgot",
  },
  invalid: {
    title: "Dieser Link ist ungültig",
    body: "Bitte öffnen Sie den Link aus der E-Mail noch einmal, am besten direkt aus der E-Mail. Ist Ihr Konto schon aktiv, melden Sie sich einfach an. Sonst erhalten Sie über „Passwort vergessen“ einen neuen Link.",
    first: "login",
  },
  missing: {
    title: "Dieser Link ist unvollständig",
    body: "In der Adresse fehlt ein Teil des Links. Bitte öffnen Sie ihn noch einmal direkt aus der E-Mail. Ist Ihr Konto schon aktiv, melden Sie sich einfach an. Sonst erhalten Sie über „Passwort vergessen“ einen neuen Link.",
    first: "login",
  },
  error: {
    title: "Der Link konnte nicht geprüft werden",
    body: "Bitte prüfen Sie Ihre Internetverbindung und laden Sie die Seite neu.",
    first: "reload",
  },
};

const LINK_STATES = Object.keys(LINK_SCREENS) as LinkState[];

function InvitePageInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get("token");

  const [validating, setValidating] = useState(true);
  const [valid, setValid] = useState(false);
  const [linkState, setLinkState] = useState<LinkState>("invalid");
  const [firstName, setFirstName] = useState("");

  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [success, setSuccess] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Validate token on load
  useEffect(() => {
    if (!token) {
      setValidating(false);
      setLinkState("missing");
      return;
    }

    fetch(`/api/auth/accept-invite?token=${encodeURIComponent(token)}`)
      .then((res) => res.json())
      .then((data) => {
        if (data.valid) {
          setValid(true);
          setFirstName(data.firstName || "");
        } else {
          setLinkState(LINK_STATES.includes(data.state) ? data.state : "invalid");
        }
      })
      .catch(() => setLinkState("error"))
      .finally(() => setValidating(false));
  }, [token]);

  function validate(): boolean {
    const errors: Record<string, string> = {};
    if (password.length < 8) {
      errors.password = "Passwort muss mindestens 8 Zeichen lang sein";
    }
    if (password !== confirmPassword) {
      errors.confirmPassword = "Passwörter stimmen nicht überein";
    }
    setFieldErrors(errors);
    return Object.keys(errors).length === 0;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!validate()) return;

    setLoading(true);
    setError("");

    try {
      const res = await fetch("/api/auth/accept-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, password }),
      });

      const data = await res.json();

      if (!res.ok) {
        // The link stopped being good while the form was open (used in
        // another tab, replaced, expired): show what to do instead.
        if (LINK_STATES.includes(data.state)) {
          setLinkState(data.state);
          setValid(false);
          return;
        }
        setError(data.error || "Ein Fehler ist aufgetreten.");
        return;
      }

      setSuccess(true);
      setTimeout(() => {
        window.location.href = "/login";
      }, 3000);
    } catch {
      setError("Ein Fehler ist aufgetreten. Bitte versuchen Sie es erneut.");
    } finally {
      setLoading(false);
    }
  }

  // Loading state
  if (validating) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
        <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" />
      </div>
    );
  }

  // No form for this link: say why, and where to go from here.
  if (!valid) {
    const screen = LINK_SCREENS[linkState];
    const primary =
      "inline-flex items-center justify-center w-full h-10 px-5 rounded-[6px] text-sm font-medium gradient-primary text-[var(--color-on-primary)] hover:opacity-90";
    const secondary = "text-sm text-[var(--color-primary)] hover:underline";
    return (
      <main className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
        <div className="w-full max-w-sm mx-4 text-center">
          <img src="/logos/platzeo-header.svg" alt="platzeo" className="h-12 w-auto mb-8 mx-auto" />
          <h1 className="text-lg font-semibold text-[var(--color-on-surface)] mb-3">{screen.title}</h1>
          <p className="text-sm text-[var(--color-on-surface-variant)] leading-relaxed mb-8">
            {screen.body}
          </p>
          {screen.first === "reload" ? (
            <button type="button" className={`${primary} cursor-pointer`} onClick={() => window.location.reload()}>
              Seite neu laden
            </button>
          ) : (
            <div className="flex flex-col items-center gap-4">
              <Link href={screen.first === "login" ? "/login" : "/forgot-password"} className={primary}>
                {screen.first === "login" ? "Zur Anmeldung" : "Neuen Link anfordern"}
              </Link>
              <Link href={screen.first === "login" ? "/forgot-password" : "/login"} className={secondary}>
                {screen.first === "login" ? "Passwort vergessen?" : "Zur Anmeldung"}
              </Link>
            </div>
          )}
        </div>
      </main>
    );
  }

  return (
    <div className="min-h-screen flex items-center justify-center bg-[var(--color-surface)]">
      <div className="w-full max-w-sm mx-4">
        {/* Logo */}
        <div className="flex flex-col items-center mb-10">
          <img
            src="/logos/platzeo-header.svg"
            alt="platzeo"
            className="h-12 w-auto mb-4"
          />
          <p className="text-sm text-[var(--color-on-surface-variant)] mt-1">
            Willkommen{firstName ? `, ${firstName}` : ""}!
          </p>
          <p className="text-xs text-[var(--color-outline)] mt-1">
            Legen Sie Ihr Passwort fest, um Ihr Konto zu aktivieren.
          </p>
        </div>

        {success ? (
          <div className="space-y-6">
            <div className="rounded-md bg-[var(--color-surface-container)] px-4 py-4">
              <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
                Ihr Konto wurde erfolgreich aktiviert! Sie werden in Kürze zur
                Anmeldung weitergeleitet…
              </p>
            </div>
            <Link
              href="/login"
              className="block text-center text-sm text-[var(--color-primary)] hover:underline"
            >
              Jetzt anmelden
            </Link>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-6">
            <Input
              label="Passwort"
              type="password"
              value={password}
              onChange={(e) => { setPassword(e.target.value); setFieldErrors({}); }}
              placeholder="Mindestens 8 Zeichen"
              autoComplete="new-password"
              error={fieldErrors.password}
            />
            <Input
              label="Passwort bestätigen"
              type="password"
              value={confirmPassword}
              onChange={(e) => { setConfirmPassword(e.target.value); setFieldErrors({}); }}
              placeholder="Passwort wiederholen"
              autoComplete="new-password"
              error={fieldErrors.confirmPassword}
            />

            {error && (
              <div className="rounded-md bg-[var(--color-error-container)] px-3 py-2">
                <p className="text-sm text-[var(--color-on-error-container)]">{error}</p>
              </div>
            )}

            <Button type="submit" className="w-full" disabled={loading}>
              {loading ? "Konto wird aktiviert..." : "Konto aktivieren"}
            </Button>
          </form>
        )}
      </div>
    </div>
  );
}
