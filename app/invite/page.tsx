"use client";

import { useState, useEffect, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import Link from "next/link";
import {
  AuthButton,
  AuthField,
  AuthMessage,
  AuthShell,
  authLinkClass,
} from "@/components/marketing/auth";
import { primaryButtonClass } from "@/components/marketing/page-shell";

export default function InvitePage() {
  return (
    <Suspense
      fallback={<Loading />}
    >
      <InvitePageInner />
    </Suspense>
  );
}

function Loading() {
  return (
    <main
      aria-busy="true"
      className="min-h-screen flex items-center justify-center bg-[var(--color-surface-container-lowest)]"
    >
      <Loader2 className="w-6 h-6 animate-spin text-[var(--color-outline)]" aria-hidden="true" />
      <span className="sr-only">Wird geladen</span>
    </main>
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
  const router = useRouter();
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
        router.push("/login");
      }, 3000);
    } catch {
      setError("Ein Fehler ist aufgetreten. Bitte versuchen Sie es erneut.");
    } finally {
      setLoading(false);
    }
  }

  if (validating) return <Loading />;

  // No form for this link: say why, and where to go from here.
  if (!valid) {
    const screen = LINK_SCREENS[linkState];
    return (
      <AuthShell title={screen.title} intro={screen.body}>
        {screen.first === "reload" ? (
          <AuthButton type="button" onClick={() => window.location.reload()}>
            Seite neu laden
          </AuthButton>
        ) : (
          <div className="flex flex-col items-start gap-2">
            <Link
              href={screen.first === "login" ? "/login" : "/forgot-password"}
              className={`${primaryButtonClass} !min-h-12 w-full !text-base`}
            >
              {screen.first === "login" ? "Zur Anmeldung" : "Neuen Link anfordern"}
            </Link>
            <Link href={screen.first === "login" ? "/forgot-password" : "/login"} className={authLinkClass}>
              {screen.first === "login" ? "Passwort vergessen?" : "Zur Anmeldung"}
            </Link>
          </div>
        )}
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title={`Willkommen${firstName ? `, ${firstName}` : ""}!`}
      intro={success ? undefined : "Legen Sie Ihr Passwort fest, um Ihr Konto zu aktivieren."}
    >
      {success ? (
        <div className="space-y-4">
          <AuthMessage tone="info">
            Ihr Konto wurde erfolgreich aktiviert! Sie werden in Kürze zur
            Anmeldung weitergeleitet…
          </AuthMessage>
          <Link href="/login" className={authLinkClass}>
            Jetzt anmelden
          </Link>
        </div>
      ) : (
        <form onSubmit={handleSubmit} noValidate className="space-y-6">
          <AuthField
            label="Passwort"
            type="password"
            value={password}
            onChange={(e) => { setPassword(e.target.value); setFieldErrors({}); }}
            hint="Mindestens 8 Zeichen"
            autoComplete="new-password"
            error={fieldErrors.password}
          />
          <AuthField
            label="Passwort bestätigen"
            type="password"
            value={confirmPassword}
            onChange={(e) => { setConfirmPassword(e.target.value); setFieldErrors({}); }}
            autoComplete="new-password"
            error={fieldErrors.confirmPassword}
          />

          {error && <AuthMessage>{error}</AuthMessage>}

          <AuthButton type="submit" disabled={loading}>
            {loading ? "Konto wird aktiviert..." : "Konto aktivieren"}
          </AuthButton>
        </form>
      )}
    </AuthShell>
  );
}
