"use client";

import { Suspense, useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Loader2 } from "lucide-react";
import { AuthButton, AuthMessage, AuthShell, authLinkClass } from "@/components/marketing/auth";
import { primaryButtonClass } from "@/components/marketing/page-shell";

export default function EmailChangePage() {
  return (
    <Suspense fallback={<Loading />}>
      <EmailChange />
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

/** What GET /api/auth/email-change says about the link. */
type MailLink =
  | { kind: "confirm"; state: "pending" | "expired" | "confirmed" | "cancelled" | "reverted"; newEmail: string }
  | {
      kind: "object";
      state: "open" | "expired" | "done";
      newEmail: string;
      /** The address the notice went to; the link puts it back. */
      oldEmail?: string;
      /** The account signs in with another address by now. */
      changed: boolean;
      /** ... and not with the one this notice named: it was changed again. */
      changedAgain?: boolean;
    };

type View =
  | { kind: "loading" }
  | { kind: "link"; link: MailLink }
  | { kind: "message"; title: string; body: string; action: "login" | "forgot" | "reload" | "none" }
  | { kind: "secured"; reverted: boolean; loginEmail: string; resetMailed: boolean };

const buttonLinkClass = `${primaryButtonClass} !min-h-12 w-full !text-base`;

const INVALID: View = {
  kind: "message",
  title: "Dieser Link ist ungültig",
  body: "Bitte öffnen Sie den Link noch einmal direkt aus der E-Mail. Wurde die Änderung erneut angefordert, gilt nur der Link aus der neuesten E-Mail.",
  action: "login",
};

function closedConfirm(state: string, newEmail: string): View {
  if (state === "confirmed") {
    return {
      kind: "message",
      title: "Diese Adresse ist bereits bestätigt",
      body: `Sie melden sich jetzt mit ${newEmail} an.`,
      action: "login",
    };
  }
  if (state === "expired") {
    return {
      kind: "message",
      title: "Dieser Link ist abgelaufen",
      body: "Der Link war 24 Stunden gültig. Ihre Anmelde-Adresse ist unverändert. Sie können die Änderung in Ihrem Konto unter „Mein Konto“ erneut anfordern.",
      action: "login",
    };
  }
  return {
    kind: "message",
    title: "Diese Änderung ist nicht mehr offen",
    body: "Die Änderung der Anmelde-Adresse wurde abgebrochen oder durch eine neuere ersetzt. Ihre Anmelde-Adresse ist unverändert.",
    action: "login",
  };
}

function EmailChange() {
  const token = useSearchParams().get("token");
  const [view, setView] = useState<View>({ kind: "loading" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (!token) {
        setView({
          kind: "message",
          title: "Dieser Link ist unvollständig",
          body: "In der Adresse fehlt ein Teil des Links. Bitte öffnen Sie ihn noch einmal direkt aus der E-Mail.",
          action: "login",
        });
        return;
      }
      try {
        const res = await fetch(`/api/auth/email-change?token=${encodeURIComponent(token)}`, { cache: "no-store" });
        const data = await res.json();
        if (cancelled) return;
        if (data.kind === "confirm") {
          setView(
            data.state === "pending"
              ? { kind: "link", link: data as MailLink }
              : closedConfirm(data.state, data.newEmail ?? ""),
          );
        } else if (data.kind === "object") {
          if (data.state === "open") setView({ kind: "link", link: data as MailLink });
          else if (data.state === "expired") {
            setView({
              kind: "message",
              title: "Dieser Link ist abgelaufen",
              body: "Der Link war 7 Tage gültig. Wenn Sie Ihr Konto nicht mehr erreichen, setzen Sie Ihr Passwort über „Passwort vergessen“ neu oder schreiben Sie an support@platzeo.de.",
              action: "forgot",
            });
          } else {
            setView({
              kind: "message",
              title: "Dieser Link wurde bereits verwendet",
              body: "Über diesen Link wurde die Änderung schon verworfen und das Konto gesichert: Die Sitzungen wurden beendet und das Passwort ersetzt. Ein neues Passwort legen Sie über den Link fest, den wir dabei gesendet haben, oder über „Passwort vergessen“.",
              action: "forgot",
            });
          }
        } else {
          setView(INVALID);
        }
      } catch {
        if (!cancelled) {
          setView({
            kind: "message",
            title: "Der Link konnte nicht geprüft werden",
            body: "Bitte prüfen Sie Ihre Internetverbindung und laden Sie die Seite neu.",
            action: "reload",
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  async function act(link: MailLink) {
    setBusy(true);
    setError("");
    try {
      const res = await fetch("/api/auth/email-change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.state === "confirmed") {
        setView({
          kind: "message",
          title: "Ihre neue Anmelde-Adresse gilt",
          body: `Sie melden sich ab sofort mit ${data.newEmail ?? link.newEmail} an. Ihr Passwort ist unverändert. An Ihre bisherige Adresse gehen keine E-Mails von platzeo mehr.`,
          action: "login",
        });
        return;
      }
      if (res.ok && data.state === "secured") {
        setView({
          kind: "secured",
          reverted: data.reverted === true,
          loginEmail: data.loginEmail ?? "",
          resetMailed: data.resetMailed === true,
        });
        return;
      }
      if (link.kind === "confirm" && typeof data.state === "string" && data.state !== "taken") {
        setView(closedConfirm(data.state === "gone" ? "cancelled" : data.state, link.newEmail));
        return;
      }
      if (link.kind === "object" && data.state === "address_taken") {
        setView({
          kind: "message",
          title: "Das Konto ist gesichert, die Adresse konnte nicht wiederhergestellt werden",
          body: data.error,
          action: "none",
        });
        return;
      }
      if (link.kind === "object" && (data.state === "gone" || data.state === "done")) {
        setView({
          kind: "message",
          title: "Dieser Link gilt nicht mehr",
          body: "Der Link wurde bereits verwendet oder ist abgelaufen. An Ihrem Konto wurde jetzt nichts geändert. Wenn Sie Ihr Konto nicht mehr erreichen, setzen Sie Ihr Passwort über „Passwort vergessen“ neu oder schreiben Sie an support@platzeo.de.",
          action: "forgot",
        });
        return;
      }
      setError(data.error || "Das hat nicht geklappt. Bitte versuchen Sie es erneut.");
    } catch {
      setError("Das hat nicht geklappt. Bitte prüfen Sie Ihre Internetverbindung und versuchen Sie es erneut.");
    } finally {
      setBusy(false);
    }
  }

  if (view.kind === "loading") return <Loading />;

  if (view.kind === "message") {
    return (
      <AuthShell title={view.title} intro={view.body}>
        {view.action === "reload" && (
          <AuthButton type="button" onClick={() => window.location.reload()}>
            Seite neu laden
          </AuthButton>
        )}
        {view.action === "login" && (
          <Link href="/login" className={buttonLinkClass}>
            Zur Anmeldung
          </Link>
        )}
        {view.action === "forgot" && (
          <Link href="/forgot-password" className={buttonLinkClass}>
            Passwort vergessen
          </Link>
        )}
      </AuthShell>
    );
  }

  if (view.kind === "secured") {
    return (
      <AuthShell
        title="Die Änderung wurde verworfen, Ihr Konto ist gesichert"
        intro={
          view.reverted
            ? `Ihre Anmelde-Adresse ist wieder ${view.loginEmail}. Alle Sitzungen wurden beendet und das bisherige Passwort gilt nicht mehr.`
            : `Ihre Anmelde-Adresse bleibt ${view.loginEmail}. Alle Sitzungen wurden beendet und das bisherige Passwort gilt nicht mehr.`
        }
      >
        <div className="space-y-5">
          <AuthMessage tone="info">
            {view.resetMailed
              ? `Wir haben einen Link für ein neues Passwort an ${view.loginEmail} gesendet. Er ist eine Stunde gültig.`
              : "Der Link für ein neues Passwort konnte gerade nicht gesendet werden. Fordern Sie ihn bitte über „Passwort vergessen“ an."}
          </AuthMessage>
          <Link href="/forgot-password" className={authLinkClass}>
            Link erneut anfordern
          </Link>
        </div>
      </AuthShell>
    );
  }

  const link = view.link;
  if (link.kind === "confirm") {
    return (
      <AuthShell
        title="Neue Anmelde-Adresse bestätigen"
        intro="Mit der Bestätigung melden Sie sich bei platzeo künftig mit dieser Adresse an. Ihr Passwort bleibt, wie es ist."
      >
        <div className="space-y-6">
          <p className="break-all text-lg font-bold text-[var(--color-on-surface)]">{link.newEmail}</p>
          {error && <AuthMessage>{error}</AuthMessage>}
          <AuthButton type="button" disabled={busy} onClick={() => act(link)}>
            {busy ? "Wird bestätigt …" : "Adresse bestätigen"}
          </AuthButton>
          <p className="text-[0.9375rem] leading-relaxed">
            Sie haben das nicht angefordert? Dann schließen Sie diese Seite einfach. Ohne Bestätigung ändert
            sich nichts.
          </p>
        </div>
      </AuthShell>
    );
  }

  return (
    <AuthShell
      title="Das war ich nicht"
      intro={
        link.changedAgain
          ? `Die Anmelde-Adresse Ihres platzeo-Kontos wurde auf ${link.newEmail} geändert und danach noch einmal. Wenn Sie das nicht waren, machen Sie hier alle Änderungen rückgängig.`
          : link.changed
            ? `Die Anmelde-Adresse Ihres platzeo-Kontos wurde auf ${link.newEmail} geändert. Wenn Sie das nicht waren, machen Sie die Änderung hier rückgängig.`
            : `Für Ihr platzeo-Konto wurde ${link.newEmail} als neue Anmelde-Adresse angefordert. Wenn Sie das nicht waren, verwerfen Sie die Änderung hier.`
      }
    >
      <div className="space-y-6">
        <div className="text-[0.9375rem] leading-relaxed">
          <p className="font-bold text-[var(--color-on-surface)]">Das passiert dann:</p>
          <ul className="mt-2 list-disc space-y-1 pl-5">
            <li>
              {link.changed
                ? link.oldEmail
                  ? `${link.oldEmail} ist wieder die Anmelde-Adresse.`
                  : "Ihre bisherige Adresse ist wieder die Anmelde-Adresse."
                : "Die Änderung wird verworfen. Ihre Anmelde-Adresse bleibt, wie sie ist."}
            </li>
            <li>Alle Sitzungen werden beendet, auch in der Staff App.</li>
            <li>
              Das bisherige Passwort gilt nicht mehr. Wer die Änderung angefordert hat, kannte es. Sie erhalten
              einen Link für ein neues Passwort.
            </li>
          </ul>
        </div>
        {error && <AuthMessage>{error}</AuthMessage>}
        <AuthButton type="button" disabled={busy} onClick={() => act(link)}>
          {busy ? "Einen Moment …" : "Änderung verwerfen und Konto sichern"}
        </AuthButton>
        <p className="text-[0.9375rem] leading-relaxed">
          Sie haben die neue Adresse selbst angefordert? Dann schließen Sie diese Seite einfach.
        </p>
      </div>
    </AuthShell>
  );
}
