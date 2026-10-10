"use client";

import { Fragment, Suspense, useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { signOut } from "next-auth/react";
import { Loader2 } from "lucide-react";
import {
  AuthButton,
  AuthField,
  AuthMessage,
  AuthShell,
  authLinkClass,
} from "@/components/marketing/auth";
import { primaryButtonClass } from "@/components/marketing/page-shell";
import { signInWithTicket } from "@/lib/sign-in-client";

export default function TeamInvitePage() {
  return (
    <Suspense fallback={<Loading />}>
      <TeamInvite />
    </Suspense>
  );
}

/**
 * An e-mail address in a sentence. It moves to the next line as a whole
 * when it fits there; if it is longer than a line it breaks after the "@" or
 * before a dot, and inside a part only when nothing else is left. `break-all`
 * cut it wherever the line ended ("tresen@hafenkueche.te" / "st").
 */
function Address({ value, plain, className }: { value: string; plain?: boolean; className?: string }) {
  const parts = value.split(/(?<=@)|(?=\.)/);
  return (
    <span className={[plain ? "" : "font-bold", "[overflow-wrap:anywhere]", className ?? ""].join(" ").trim()}>
      {parts.map((part, i) => (
        <Fragment key={i}>
          {i > 0 && <wbr />}
          {part}
        </Fragment>
      ))}
    </span>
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

/** GET /api/auth/team-invitation for a link that can still be answered. */
type OpenInvitation = {
  state: "pending";
  restaurantName: string;
  roleLabel: string;
  inviterName: string | null;
  firstName: string;
  email: string;
  expiresAt: string;
  hasAccount: boolean;
  signedInAs: { email: string; matches: boolean } | null;
};

type ClosedState = "expired" | "accepted" | "declined" | "withdrawn" | "invalid" | "missing" | "error";

type View =
  | { kind: "loading" }
  | { kind: "open"; invitation: OpenInvitation }
  | { kind: "closed"; state: ClosedState; restaurantName: string | null }
  | {
      kind: "joined";
      restaurantId: string;
      restaurantName: string;
      created: boolean;
      email: string;
      /** Somebody else's session in this browser (a new account was created next to it). */
      otherSession: string | null;
    }
  | { kind: "declinedNow"; restaurantName: string };

const CLOSED_STATES: ClosedState[] = ["expired", "accepted", "declined", "withdrawn", "invalid", "missing"];

const buttonLinkClass = `${primaryButtonClass} !min-h-12 w-full !text-base`;

function closedScreen(state: ClosedState, restaurant: string | null): { title: string; body: string } {
  const place = restaurant ?? "das Restaurant";
  switch (state) {
    case "expired":
      return {
        title: "Diese Einladung ist abgelaufen",
        body: `Der Link war 72 Stunden gültig. Bitten Sie ${place}, Ihnen die Einladung noch einmal zu senden.`,
      };
    case "accepted":
      return {
        title: "Diese Einladung wurde bereits angenommen",
        body: `Sie gehören zum Team von ${place}. Melden Sie sich mit Ihrer E-Mail-Adresse und Ihrem Passwort an.`,
      };
    case "declined":
      return {
        title: "Diese Einladung wurde abgelehnt",
        body: `Es wurde kein Zugang angelegt. War das ein Versehen, bitten Sie ${place} um eine neue Einladung.`,
      };
    case "withdrawn":
      return {
        title: "Diese Einladung wurde zurückgezogen",
        body: `${restaurant ?? "Das Restaurant"} hat die Einladung zurückgenommen. Es wurde kein Zugang angelegt.`,
      };
    case "missing":
      return {
        title: "Dieser Link ist unvollständig",
        body: "In der Adresse fehlt ein Teil des Links. Bitte öffnen Sie ihn noch einmal direkt aus der E-Mail.",
      };
    case "error":
      return {
        title: "Die Einladung konnte nicht geladen werden",
        body: "Bitte prüfen Sie Ihre Internetverbindung und laden Sie die Seite neu.",
      };
    default:
      return {
        title: "Dieser Link ist ungültig",
        body: "Bitte öffnen Sie den Link noch einmal direkt aus der E-Mail. Wurde die Einladung erneut gesendet, gilt nur der Link aus der neuesten E-Mail.",
      };
  }
}

function TeamInvite() {
  const token = useSearchParams().get("token");
  const [view, setView] = useState<View>({ kind: "loading" });
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<"accept" | "decline" | "open" | null>(null);
  const [askDecline, setAskDecline] = useState(false);

  const load = useCallback(async () => {
    if (!token) {
      setView({ kind: "closed", state: "missing", restaurantName: null });
      return;
    }
    try {
      const res = await fetch(`/api/auth/team-invitation?token=${encodeURIComponent(token)}`, {
        cache: "no-store",
      });
      const data = await res.json();
      if (data.state === "pending") setView({ kind: "open", invitation: data as OpenInvitation });
      else {
        setView({
          kind: "closed",
          state: CLOSED_STATES.includes(data.state) ? data.state : "invalid",
          restaurantName: typeof data.restaurantName === "string" ? data.restaurantName : null,
        });
      }
    } catch {
      setView({ kind: "closed", state: "error", restaurantName: null });
    }
  }, [token]);

  useEffect(() => {
    (async () => {
      await load();
    })();
  }, [load]);

  async function answer(action: "accept" | "decline", invitation: OpenInvitation) {
    if (action === "accept" && !invitation.hasAccount) {
      const errors: Record<string, string> = {};
      if (password.length < 8) errors.password = "Das Passwort muss mindestens 8 Zeichen lang sein.";
      if (password !== confirmPassword) errors.confirmPassword = "Die beiden Passwörter stimmen nicht überein.";
      setFieldErrors(errors);
      if (Object.keys(errors).length > 0) return;
    }
    setBusy(action);
    setError("");
    try {
      const res = await fetch("/api/auth/team-invitation", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          action,
          ...(action === "accept" && !invitation.hasAccount ? { password } : {}),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.state === "accepted" && data.created === true && typeof data.ticket === "string") {
        // A new account: sign in with it and open the restaurant, instead of
        // the login form. Somebody else's session in this browser ends first
        // (V2M-A5), so nothing of it carries over.
        if (invitation.signedInAs) await signOut({ redirect: false });
        if (await signInWithTicket(data.ticket)) {
          await openRestaurant(data.restaurantId);
          return;
        }
      }
      if (res.ok && data.state === "accepted") {
        setView({
          kind: "joined",
          restaurantId: data.restaurantId,
          restaurantName: data.restaurantName ?? invitation.restaurantName,
          created: data.created === true,
          email: invitation.email,
          otherSession:
            data.created === true && invitation.signedInAs && !invitation.signedInAs.matches
              ? invitation.signedInAs.email
              : null,
        });
        return;
      }
      if (res.ok && data.state === "declined") {
        setView({ kind: "declinedNow", restaurantName: invitation.restaurantName });
        return;
      }
      // The link stopped being open while the page was shown, or the account
      // situation changed (signed out, an account appeared): look again.
      const accountChanged = data.code === "LOGIN_REQUIRED" || data.code === "WRONG_ACCOUNT";
      if (CLOSED_STATES.includes(data.state) || accountChanged) {
        await load();
        if (accountChanged) setError(data.error ?? "");
        return;
      }
      if (data.errors?.password) setFieldErrors({ password: data.errors.password });
      else setError(data.error || "Das hat nicht geklappt. Bitte versuchen Sie es erneut.");
    } catch {
      setError("Das hat nicht geklappt. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.");
    } finally {
      setBusy(null);
    }
  }

  /** Make the restaurant the active one, then go to its admin. */
  async function openRestaurant(restaurantId: string) {
    setBusy("open");
    try {
      await fetch("/api/admin/me/restaurant", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ restaurantId }),
      });
    } catch {
      // The admin then opens with the restaurant that was active before.
    }
    // A full load: the admin reads the active restaurant on the server.
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination
    window.location.assign("/admin/dashboard");
  }

  if (view.kind === "loading") return <Loading />;

  if (view.kind === "closed") {
    const screen = closedScreen(view.state, view.restaurantName);
    return (
      <AuthShell title={screen.title} intro={screen.body}>
        {view.state === "error" ? (
          <AuthButton type="button" onClick={() => window.location.reload()}>
            Seite neu laden
          </AuthButton>
        ) : (
          <Link href="/login" className={view.state === "accepted" ? buttonLinkClass : authLinkClass}>
            Zur Anmeldung
          </Link>
        )}
      </AuthShell>
    );
  }

  if (view.kind === "declinedNow") {
    return (
      <AuthShell
        title="Sie haben die Einladung abgelehnt"
        intro={`${view.restaurantName} sieht, dass Sie abgelehnt haben. Es wurde kein Zugang und kein Konto angelegt. Sie müssen nichts weiter tun.`}
      >
        <Link href="/" className={authLinkClass}>
          Zur Startseite von platzeo
        </Link>
      </AuthShell>
    );
  }

  if (view.kind === "joined") {
    return view.created ? (
      <AuthShell
        title={`Willkommen im Team von ${view.restaurantName}`}
        intro={
          <>
            Ihr Konto ist angelegt. Melden Sie sich mit <Address value={view.email} plain /> und Ihrem neuen
            Passwort an.
          </>
        }
      >
        {view.otherSession ? (
          // Somebody else is signed in here: the login page would lead
          // straight into that person's admin (V2M-A5).
          <div className="space-y-4">
            <AuthMessage tone="info">
              In diesem Browser ist noch <Address value={view.otherSession} />{" "}
              angemeldet. Dieses Konto wird hier abgemeldet, damit Sie sich mit Ihrem eigenen anmelden können.
            </AuthMessage>
            <AuthButton
              type="button"
              disabled={busy === "open"}
              onClick={() => {
                setBusy("open");
                void signOut({ callbackUrl: "/login" });
              }}
            >
              {busy === "open" ? "Wird abgemeldet …" : "Abmelden und zur Anmeldung"}
            </AuthButton>
          </div>
        ) : (
          <Link href="/login" className={buttonLinkClass}>
            Zur Anmeldung
          </Link>
        )}
      </AuthShell>
    ) : (
      <AuthShell
        title={`Sie gehören jetzt zum Team von ${view.restaurantName}`}
        intro="Das Restaurant steht ab sofort in Ihrer Restaurant-Auswahl. Ihre anderen Restaurants bleiben unverändert."
      >
        <AuthButton type="button" disabled={busy === "open"} onClick={() => openRestaurant(view.restaurantId)}>
          {busy === "open" ? "Wird geöffnet …" : `${view.restaurantName} öffnen`}
        </AuthButton>
      </AuthShell>
    );
  }

  const invitation = view.invitation;
  const here = `/invite/team?token=${encodeURIComponent(token ?? "")}`;
  const loginHref = `/login?callbackUrl=${encodeURIComponent(here)}`;
  const from = invitation.inviterName ? `${invitation.inviterName} lädt Sie ein` : "Sie sind eingeladen";
  const intro = `${from}, im Team von ${invitation.restaurantName} mitzuarbeiten. Ihre Rolle dort: ${invitation.roleLabel}.`;
  const signedInAs = invitation.signedInAs;
  const wrongAccount = invitation.hasAccount && signedInAs !== null && !signedInAs.matches;
  const ownAccount = invitation.hasAccount && signedInAs?.matches === true;
  const address = (value: string) => <Address value={value} className="text-[var(--color-on-surface)]" />;

  return (
    <AuthShell title={`Einladung ins Team von ${invitation.restaurantName}`} intro={intro}>
      <div className="space-y-6">
        {!invitation.hasAccount && (
          <form
            noValidate
            className="space-y-6"
            onSubmit={(e) => {
              e.preventDefault();
              void answer("accept", invitation);
            }}
          >
            <p className="leading-relaxed">
              Legen Sie ein Passwort fest, um die Einladung anzunehmen. Sie melden sich danach mit{" "}
              {address(invitation.email)} an.
            </p>
            {signedInAs && (
              <AuthMessage tone="info">
                In diesem Browser ist <Address value={signedInAs.email} />{" "}
                angemeldet. Die Einladung gilt für{" "}
                <Address value={invitation.email} />: Mit dem Passwort legen Sie dafür
                ein eigenes Konto an. Das angemeldete Konto bleibt, wie es ist.
              </AuthMessage>
            )}
            <AuthField
              label="Passwort"
              type="password"
              name="password"
              value={password}
              onChange={(e) => {
                setPassword(e.target.value);
                setFieldErrors({});
              }}
              hint="Mindestens 8 Zeichen"
              autoComplete="new-password"
              error={fieldErrors.password}
            />
            <AuthField
              label="Passwort wiederholen"
              type="password"
              name="confirmPassword"
              value={confirmPassword}
              onChange={(e) => {
                setConfirmPassword(e.target.value);
                setFieldErrors({});
              }}
              autoComplete="new-password"
              error={fieldErrors.confirmPassword}
            />
            {error && <AuthMessage>{error}</AuthMessage>}
            <AuthButton type="submit" disabled={busy !== null}>
              {busy === "accept" ? "Wird angenommen …" : "Einladung annehmen"}
            </AuthButton>
          </form>
        )}

        {invitation.hasAccount && signedInAs === null && (
          <>
            <p className="leading-relaxed">
              Zu {address(invitation.email)} gibt es bereits ein platzeo-Konto. Melden Sie sich an, dann können
              Sie die Einladung annehmen.
            </p>
            {error && <AuthMessage>{error}</AuthMessage>}
            <Link href={loginHref} className={buttonLinkClass}>
              Anmelden und fortfahren
            </Link>
          </>
        )}

        {wrongAccount && signedInAs && (
          <>
            <AuthMessage tone="info">
              Sie sind als <Address value={signedInAs.email} /> angemeldet. Die
              Einladung gilt für <Address value={invitation.email} />. Bitte melden Sie
              sich mit diesem Konto an.
            </AuthMessage>
            <AuthButton type="button" onClick={() => signOut({ callbackUrl: loginHref })}>
              Abmelden und anderes Konto verwenden
            </AuthButton>
          </>
        )}

        {ownAccount && (
          <>
            <p className="leading-relaxed">
              Sie sind als {address(invitation.email)} angemeldet. Wenn Sie annehmen, steht{" "}
              {invitation.restaurantName} in Ihrer Restaurant-Auswahl.
            </p>
            {error && <AuthMessage>{error}</AuthMessage>}
            <AuthButton type="button" disabled={busy !== null} onClick={() => answer("accept", invitation)}>
              {busy === "accept" ? "Wird angenommen …" : "Einladung annehmen"}
            </AuthButton>
          </>
        )}

        {askDecline ? (
          <div className="space-y-2 border-t border-[var(--color-outline-variant)] pt-5">
            <p className="text-[0.9375rem] leading-relaxed text-[var(--color-on-surface)]">
              Einladung von {invitation.restaurantName} wirklich ablehnen? Das Restaurant sieht, dass Sie
              abgelehnt haben.
            </p>
            <div className="flex flex-wrap gap-x-6 gap-y-1">
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => answer("decline", invitation)}
                className={`${authLinkClass} cursor-pointer !text-[var(--color-error)] disabled:opacity-50`}
              >
                {busy === "decline" ? "Wird abgelehnt …" : "Ja, ablehnen"}
              </button>
              <button
                type="button"
                disabled={busy !== null}
                onClick={() => setAskDecline(false)}
                className={`${authLinkClass} cursor-pointer disabled:opacity-50`}
              >
                Abbrechen
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            disabled={busy !== null}
            onClick={() => setAskDecline(true)}
            className={`${authLinkClass} cursor-pointer disabled:opacity-50`}
          >
            Einladung ablehnen
          </button>
        )}
      </div>
    </AuthShell>
  );
}
