"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Check, ChevronDown, Circle, CircleDot, Loader2 } from "lucide-react";
import { useAccess } from "@/components/access-provider";
import { missingLegalLinks } from "@/lib/organisation/legal-links";
import { onSetupChanged } from "@/lib/organisation/setup-events";
import type { SetupState, SetupStep } from "@/lib/organisation/setup";
import { restaurantOrigin } from "@/lib/restaurant-url";
import { cn } from "@/lib/utils";
import { ASSISTANT_STARTER, AssistantInstructions } from "./assistant-connect";

const HIDDEN_KEY = "platzeo_setup_guide_hidden";
const COLLAPSED_KEY = "platzeo_setup_guide_collapsed";

// The step links and the buttons in the header stand alone in their row: on
// a phone and on any touch screen they get the 44 px a finger needs
// (V2A-204). Links inside a sentence stay as they are.
const TOUCH_TARGET =
  "max-sm:inline-flex max-sm:min-h-11 max-sm:items-center pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center";

const LINK = "font-medium text-[var(--color-primary)] hover:underline";

// The action of the step to do next: a small filled button.
const PRIMARY_ACTION =
  "gradient-primary inline-flex h-9 items-center justify-center gap-1.5 rounded-[6px] px-3.5 text-sm font-medium text-[var(--color-on-primary)] hover:opacity-90 active:opacity-80 disabled:opacity-60 cursor-pointer max-sm:h-11 pointer-coarse:h-11";

/** The guide's steps: the three of setup.ts, plus the address of a signup. */
type GuideStepId = SetupStep | "email";

type State = SetupState & {
  emailVerified?: boolean;
  /** The answer to "how do you want to set up?"; null until given. */
  setupMethod?: "self" | "assistant" | null;
  /** The AI assistant connected over MCP, if one is. */
  assistant?: { name: string; connectedAt: string } | null;
  /** The address of the MCP server, to paste into the assistant. */
  mcpUrl?: string;
};

// While an assistant does the setup, the guide asks this often for news, so
// its ticks follow the conversation in the other window.
const ASSISTANT_POLL_MS = 5000;

// The quiet second choice next to PRIMARY_ACTION.
const QUIET_ACTION =
  "inline-flex h-9 items-center justify-center rounded-[6px] bg-[var(--color-surface-container-high)] px-3.5 text-sm font-medium text-[var(--color-on-surface)] hover:opacity-90 active:opacity-80 disabled:opacity-60 cursor-pointer max-sm:h-11 pointer-coarse:h-11";

const STEP_TEXT: Record<GuideStepId, { name: string; open: string; done: string; why: string }> = {
  email: {
    name: "E-Mail-Adresse",
    open: "E-Mail-Adresse bestätigen",
    done: "Ihre E-Mail-Adresse ist bestätigt",
    why: "",
  },
  hours: {
    name: "Öffnungszeiten",
    open: "Öffnungszeiten eintragen",
    done: "Öffnungszeiten sind eingetragen",
    why: "Aus ihnen ergeben sich die Zeiten, die Gäste buchen können.",
  },
  tables: {
    name: "Tische",
    open: "Mindestens einen Tisch anlegen",
    done: "Tische sind angelegt",
    why: "Reservierungen werden Ihren Tischen zugeordnet. Für den Anfang genügt einer.",
  },
  bookingPage: {
    name: "Buchungsseite",
    open: "Buchungsseite einschalten",
    done: "Die Buchungsseite ist eingeschaltet",
    why: "",
  },
};

// Where each step is done. Open steps lead straight to the form; a done step
// to the page where it can be changed.
const STEP_HREF: Record<Exclude<GuideStepId, "email">, { open: string; done: string }> = {
  hours: { open: "/admin/settings?tab=hours", done: "/admin/settings?tab=hours" },
  tables: { open: "/admin/settings/tables?new=1", done: "/admin/settings/tables" },
  bookingPage: { open: "/admin/booking-page", done: "/admin/booking-page" },
};

function stored(key: string, restaurantId: string): boolean {
  try {
    return window.localStorage.getItem(`${key}:${restaurantId}`) === "1";
  } catch {
    return false;
  }
}

function store(key: string, restaurantId: string, on: boolean) {
  try {
    if (on) window.localStorage.setItem(`${key}:${restaurantId}`, "1");
    else window.localStorage.removeItem(`${key}:${restaurantId}`);
  } catch {
    // Without storage it lasts until the next page load.
  }
}

/**
 * First steps of a restaurant that cannot take online bookings yet: for a
 * signup the confirmation of its address, then opening hours, a table, and
 * for a restaurant in setup the switch that puts the booking page online
 * (decision B19). Shown above every admin page to the people who can do
 * these things, until everything is done. The same guide for a restaurant
 * that was just added and for one that just signed up.
 *
 * Every step links to the place where it is done, and a step is ticked the
 * moment it is saved, in this tab or another (lib/organisation/setup-events).
 */
export function SetupGuide() {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const { overview, can } = useAccess();
  const restaurantId = overview.restaurant?.id ?? null;
  const maySetUp = can("settings.booking_page");
  // Connecting an assistant is connecting an application (OAuth).
  const mayConnect = can("integrations.oauth.authorize");
  // `emailVerified`: whether the person looking may switch the page on yet
  // (a signup waits for the confirmation of its address).
  const [state, setState] = useState<State | null>(null);
  const [hidden, setHidden] = useState(false);
  const [collapsed, setCollapsed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Set when the last step was done while the guide was on screen: the
  // confirmation replaces it until the person moves on.
  const [finished, setFinished] = useState<State | null>(null);
  const [mail, setMail] = useState<"idle" | "sending" | "sent">("idle");
  const [mailError, setMailError] = useState<string | null>(null);
  // Steps ticked while the guide was on screen: their tick appears with a
  // short animation, and a screen reader hears what was done.
  const [justDone, setJustDone] = useState<Set<GuideStepId>>(new Set());
  const [announcement, setAnnouncement] = useState("");
  const previous = useRef<State | null>(null);
  // The address step stays in the list once it was there, so that it is
  // ticked rather than vanishing when the link from the mail is used.
  const [askedForEmail, setAskedForEmail] = useState(false);

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/setup", { credentials: "include", cache: "no-store" });
      if (!res.ok) return;
      setState((await res.json()) as State);
    } catch {
      // The guide is an extra; a failed request must not disturb the page.
    }
  }, []);

  useEffect(() => {
    if (!maySetUp || !restaurantId) return;
    setHidden(stored(HIDDEN_KEY, restaurantId));
    setCollapsed(stored(COLLAPSED_KEY, restaurantId));
    void load();
  }, [maySetUp, restaurantId, pathname, load]);

  useEffect(() => {
    if (!maySetUp || !restaurantId) return;
    // A step is saved on this page, in another tab, or the address is
    // confirmed through the link in the mail.
    const stop = onSetupChanged(() => void load());
    const onFocus = () => void load();
    window.addEventListener("focus", onFocus);
    return () => {
      stop();
      window.removeEventListener("focus", onFocus);
    };
  }, [maySetUp, restaurantId, load]);

  // An assistant at work: ask for news while this tab is in view.
  const assistantAtWork =
    !!state?.steps && (state.setupMethod === "assistant" || !!state.assistant) && mayConnect;
  useEffect(() => {
    if (!assistantAtWork) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, ASSISTANT_POLL_MS);
    return () => window.clearInterval(timer);
  }, [assistantAtWork, load]);

  // What changed since the last answer: new ticks, and the end of the guide.
  useEffect(() => {
    if (!state) return;
    if (state.emailVerified === false) setAskedForEmail(true);
    const before = previous.current;
    previous.current = state;
    if (!before) return;

    const ticked: GuideStepId[] = [];
    if (before.emailVerified === false && state.emailVerified !== false) ticked.push("email");
    if (!before.hasHours && state.hasHours) ticked.push("hours");
    if (!before.hasTables && state.hasTables) ticked.push("tables");
    if (!before.bookingPageActive && state.bookingPageActive) ticked.push("bookingPage");
    if (ticked.length > 0) {
      setJustDone((done) => new Set([...done, ...ticked]));
      setAnnouncement(ticked.map((id) => STEP_TEXT[id].done).join(". ") + ".");
    }
    // The banner about the address is drawn by the server layout.
    if (ticked.includes("email")) router.refresh();
    if (before.steps && !state.steps) setFinished(state);
  }, [state, router]);

  // The confirmation stays until the person moves on.
  useEffect(() => setFinished(null), [pathname]);

  if (!maySetUp || !restaurantId) return null;

  if (finished) return <Finished state={finished} />;

  const steps = state?.steps ?? null;
  if (!state || !steps || hidden) return null;

  const awaitsEmail = state.emailVerified === false;
  const list: Array<{ id: GuideStepId; done: boolean }> = [
    ...(askedForEmail || awaitsEmail ? [{ id: "email" as const, done: !awaitsEmail }] : []),
    ...steps,
  ];
  const openCount = list.filter((s) => !s.done).length;
  const prerequisitesDone = state.hasHours && state.hasTables;
  const legalMissing = missingLegalLinks(state);
  const legalPlural = !state.hasImprintLink && !state.hasPrivacyLink;
  // The step to do next. The switch waits for the others, so while it does,
  // the next one is the first open step that can be done now.
  const current = list.find((s) => !s.done && (s.id !== "bookingPage" || (prerequisitesDone && !awaitsEmail)))?.id;

  async function goLive() {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await fetch("/api/admin/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ bookingPageActive: true }),
      });
      const body = (await res.json().catch(() => null)) as (State & { error?: string }) | null;
      if (!res.ok || !body) {
        // Something changed meanwhile (a table deleted in another tab).
        void load();
        throw new Error(body?.error ?? "Die Buchungsseite konnte nicht eingeschaltet werden.");
      }
      // The answer has the steps; the method and the assistant stay.
      setState((before) => ({ ...before, ...body }));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Die Buchungsseite konnte nicht eingeschaltet werden.");
    } finally {
      setBusy(false);
    }
  }

  async function resendMail() {
    setMail("sending");
    setMailError(null);
    try {
      const res = await fetch("/api/auth/verify-email", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
      });
      if (res.ok) {
        setMail("sent");
        return;
      }
      if (res.status === 409) {
        // Confirmed in another tab meanwhile.
        setMail("idle");
        void load();
        return;
      }
      const data = (await res.json().catch(() => null)) as { error?: string } | null;
      setMailError(data?.error ?? "Die E-Mail konnte nicht gesendet werden.");
      setMail("idle");
    } catch {
      setMailError("Die E-Mail konnte nicht gesendet werden.");
      setMail("idle");
    }
  }

  async function chooseMethod(method: "self" | "assistant") {
    setState((before) => (before ? { ...before, setupMethod: method } : before));
    try {
      await fetch("/api/admin/setup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ setupMethod: method }),
      });
    } catch {
      // The choice only steers this guide; it is asked again next time.
    }
  }

  function hide() {
    store(HIDDEN_KEY, restaurantId!, true);
    setHidden(true);
  }

  function toggle() {
    store(COLLAPSED_KEY, restaurantId!, !collapsed);
    setCollapsed(!collapsed);
  }

  /** Why a step cannot be done yet, or null. */
  function waitsFor(id: GuideStepId): string | null {
    if (id !== "bookingPage") return null;
    if (!prerequisitesDone && awaitsEmail) {
      return "Möglich, sobald Öffnungszeiten und Tische eingetragen sind und Sie Ihre E-Mail-Adresse bestätigt haben.";
    }
    if (awaitsEmail) return "Möglich, sobald Sie Ihre E-Mail-Adresse mit dem Link aus unserer E-Mail bestätigt haben.";
    if (!prerequisitesDone) return "Möglich, sobald Öffnungszeiten und Tische eingetragen sind.";
    return null;
  }

  function description(id: GuideStepId, done: boolean): React.ReactNode {
    if (done) return STEP_TEXT[id].done + ".";
    if (id === "email") {
      return (
        <>
          Wir haben einen Link an <span className="text-[var(--color-on-surface)] [overflow-wrap:anywhere]">{overview.user.email}</span>{" "}
          geschickt. Alles andere können Sie schon jetzt einrichten.
        </>
      );
    }
    if (id === "bookingPage") {
      return (
        waitsFor(id) ?? (
          <>
            Danach können Gäste unter{" "}
            <span className="text-[var(--color-on-surface)] [overflow-wrap:anywhere]">{state!.slug}.platzeo.de</span>{" "}
            reservieren.
          </>
        )
      );
    }
    return STEP_TEXT[id].why;
  }

  function action(id: GuideStepId, done: boolean): React.ReactNode {
    const text = STEP_TEXT[id];
    const isCurrent = id === current;
    if (id === "email") {
      if (done) return null;
      return (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button
            type="button"
            onClick={resendMail}
            disabled={mail !== "idle"}
            className={cn(isCurrent ? PRIMARY_ACTION : cn(LINK, "cursor-pointer text-sm disabled:opacity-60", TOUCH_TARGET))}
          >
            {mail === "sending" && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            {mail === "sent" ? "Link gesendet" : mail === "sending" ? "Wird gesendet …" : "Link erneut senden"}
          </button>
          {mail === "sent" && (
            <span className="text-xs text-[var(--color-on-surface-variant)]">Bitte prüfen Sie auch den Spam-Ordner.</span>
          )}
          {mailError && (
            <span role="alert" className="text-xs text-[var(--color-error)]">
              {mailError}
            </span>
          )}
        </span>
      );
    }
    const href = STEP_HREF[id];
    if (done) {
      return (
        <Link
          href={href.done}
          aria-label={`${text.name} ändern`}
          className={cn("text-sm text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] hover:underline", TOUCH_TARGET)}
        >
          Ändern
        </Link>
      );
    }
    if (id === "bookingPage") {
      const preview = (
        <Link href={href.open} className={cn(LINK, "text-sm", TOUCH_TARGET)}>
          Vorschau ansehen
        </Link>
      );
      if (waitsFor(id)) return preview;
      return (
        <span className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <button type="button" onClick={goLive} disabled={busy} className={PRIMARY_ACTION}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />}
            {busy ? "Wird eingeschaltet …" : text.open}
          </button>
          {preview}
        </span>
      );
    }
    return (
      <Link href={href.open} className={isCurrent ? PRIMARY_ACTION : cn(LINK, "text-sm", TOUCH_TARGET)}>
        {text.open}
      </Link>
    );
  }

  const doneCount = list.length - openCount;

  return (
    <section
      aria-labelledby="setup-guide-heading"
      data-testid="setup-guide"
      className="flex-shrink-0 border-b border-[var(--color-surface-container)] bg-[var(--color-surface-container-low)] px-4 py-4 sm:px-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
        <div className="min-w-0">
          <h2 id="setup-guide-heading" className="text-sm font-medium text-[var(--color-on-surface)]">
            {openCount === 1
              ? "Noch ein Schritt, bis Gäste online reservieren können"
              : `Noch ${openCount} Schritte, bis Gäste online reservieren können`}
          </h2>
          <p className="text-xs text-[var(--color-on-surface-variant)]">
            {doneCount} von {list.length} erledigt
          </p>
        </div>
        <div className="flex items-center gap-4">
          <button
            type="button"
            onClick={toggle}
            aria-expanded={!collapsed}
            aria-controls="setup-guide-steps"
            className={cn(
              "flex cursor-pointer items-center gap-1 text-xs text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]",
              TOUCH_TARGET,
            )}
          >
            {collapsed ? "Schritte zeigen" : "Einklappen"}
            <ChevronDown
              className={cn("h-3.5 w-3.5 transition-transform", !collapsed && "rotate-180")}
              aria-hidden
            />
          </button>
          <button
            type="button"
            onClick={hide}
            className={cn(
              "cursor-pointer text-xs text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)] hover:underline",
              TOUCH_TARGET,
            )}
          >
            Ausblenden
          </button>
        </div>
      </div>

      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>

      {collapsed ? (
        // One bar per step: the state of the guide in a single line.
        <div className="mt-3 flex gap-1.5" aria-hidden>
          {list.map((step) => (
            <span
              key={step.id}
              className="h-[3px] flex-1 rounded-full transition-colors duration-500"
              style={{ background: segmentColor(step.done, step.id === current) }}
            />
          ))}
        </div>
      ) : (
        <div id="setup-guide-steps">
          {mayConnect && (
            <AssistantChoice state={state} onChoose={chooseMethod} />
          )}
          <ol
            aria-label="Schritte bis zur Buchungsseite"
            className={cn(
              "mt-4 grid gap-x-6 gap-y-4 sm:grid-cols-2",
              list.length === 4 ? "xl:grid-cols-4" : "lg:grid-cols-3",
            )}
          >
            {list.map((step) => {
              const isCurrent = step.id === current;
              const waits = !step.done && !!waitsFor(step.id);
              return (
                <li
                  key={step.id}
                  data-step={step.id}
                  data-done={step.done}
                  aria-current={isCurrent ? "step" : undefined}
                  className="flex flex-col gap-1.5 border-l-[3px] pl-3 transition-colors duration-500 sm:border-l-0 sm:border-t-[3px] sm:pl-0 sm:pt-3"
                  style={{ borderColor: segmentColor(step.done, isCurrent) }}
                >
                  <div className="flex items-start gap-2">
                    <StepIcon done={step.done} current={isCurrent} animate={justDone.has(step.id)} />
                    <div className="min-w-0">
                      <p
                        className={cn(
                          "text-sm font-medium leading-snug",
                          waits ? "text-[var(--color-on-surface-variant)]" : "text-[var(--color-on-surface)]",
                        )}
                      >
                        {STEP_TEXT[step.id].name}
                      </p>
                      <p className="mt-0.5 text-xs leading-snug text-[var(--color-on-surface-variant)]">
                        {description(step.id, step.done)}
                      </p>
                    </div>
                  </div>
                  <div className="pl-6">{action(step.id, step.done)}</div>
                </li>
              );
            })}
          </ol>

          <Recommended state={state} legalMissing={legalMissing} legalPlural={legalPlural} />

          {error && (
            <p role="alert" className="mt-3 text-sm text-[var(--color-error)]">
              {error}
            </p>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * The guide's first question for a restaurant in setup: do the steps here,
 * or let an AI assistant do them in a conversation (MCP server, lib/mcp).
 * Once the assistant is chosen or connected, how to connect it and whether
 * it is. The steps below stay and are ticked as the assistant works.
 */
function AssistantChoice({
  state,
  onChoose,
}: {
  state: State;
  onChoose: (method: "self" | "assistant") => void;
}) {
  const assistant = state.assistant ?? null;
  const chosen = state.setupMethod ?? null;

  if (assistant) {
    return (
      <div data-testid="setup-assistant" data-connected="true" className="mt-4 max-w-2xl text-sm leading-relaxed">
        <p className="flex items-start gap-2 text-[var(--color-on-surface)]">
          <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-[var(--color-primary)]" aria-hidden />
          <span>
            {assistant.name} ist mit Platzeo verbunden. Schreiben Sie dort zum Beispiel „{ASSISTANT_STARTER}“
            Die Schritte unten werden abgehakt, sobald sie eingetragen sind.
          </span>
        </p>
      </div>
    );
  }

  if (chosen === "assistant") {
    return (
      <div data-testid="setup-assistant" data-connected="false" className="mt-4 max-w-2xl">
        <p className="text-sm font-medium text-[var(--color-on-surface)]">Mit Ihrem KI-Assistenten einrichten</p>
        {state.mcpUrl && <AssistantInstructions mcpUrl={state.mcpUrl} className="mt-3" />}
        <p className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-[var(--color-on-surface-variant)]">
          <span className="inline-flex items-center gap-1.5" role="status">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            Noch nicht verbunden
          </span>
          <button
            type="button"
            onClick={() => onChoose("self")}
            className={cn("cursor-pointer hover:text-[var(--color-on-surface)] hover:underline", TOUCH_TARGET)}
          >
            Doch selbst einrichten
          </button>
        </p>
      </div>
    );
  }

  if (chosen === "self" || state.status !== "setup") return null;

  return (
    <div data-testid="setup-choice" className="mt-4 max-w-2xl">
      <p className="text-sm font-medium text-[var(--color-on-surface)]">Wie möchten Sie einrichten?</p>
      <p className="mt-0.5 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
        Sie können die Schritte selbst erledigen oder Ihren KI-Assistenten (Claude, ChatGPT oder einen anderen, der
        MCP unterstützt) im Gespräch einrichten lassen. Er fragt nach Öffnungszeiten und Tischen und trägt sie für
        Sie ein.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" onClick={() => onChoose("assistant")} className={PRIMARY_ACTION}>
          Mit KI-Assistent einrichten
        </button>
        <button type="button" onClick={() => onChoose("self")} className={QUIET_ACTION}>
          Selbst einrichten
        </button>
      </div>
    </div>
  );
}

function segmentColor(done: boolean, current: boolean): string {
  if (done) return "var(--color-primary)";
  if (current) return "color-mix(in srgb, var(--color-primary) 35%, transparent)";
  return "var(--color-surface-container-high)";
}

function StepIcon({ done, current, animate }: { done: boolean; current: boolean; animate: boolean }) {
  if (done) {
    return (
      <span
        className={cn(
          "mt-px flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)]",
          animate && "motion-safe:animate-[popIn_300ms_ease-out]",
        )}
        aria-hidden
      >
        <Check className="h-3 w-3 text-[var(--color-on-primary)]" strokeWidth={3} />
      </span>
    );
  }
  const Icon = current ? CircleDot : Circle;
  return (
    <Icon
      className={cn(
        "mt-px h-4 w-4 flex-shrink-0",
        current ? "text-[var(--color-primary)]" : "text-[var(--color-outline)]",
      )}
      aria-hidden
    />
  );
}

/**
 * Not steps and never a condition for going live (setup.ts): contact data in
 * the profile and the two legal links of the booking page. Each links to its
 * field and is ticked like a step.
 */
function Recommended({
  state,
  legalMissing,
  legalPlural,
}: {
  state: State;
  legalMissing: string | null;
  legalPlural: boolean;
}) {
  // The field to start with: the first of the two links that is missing.
  const legalField = !state.hasImprintLink ? "impressum-url" : "datenschutz-url";
  return (
    <div className="mt-5 border-t border-[var(--color-surface-container)] pt-3">
      <p className="text-xs text-[var(--color-on-surface-variant)]">
        Kein Muss für den Start, aber Gäste erwarten es:
      </p>
      <ul className="mt-1.5 space-y-1">
        <li className="flex items-start gap-2 text-sm leading-snug" data-done={state.hasContact}>
          <SmallTick done={state.hasContact} />
          {state.hasContact ? (
            <span className="text-[var(--color-on-surface-variant)]">
              Telefon oder E-Mail-Adresse sind im{" "}
              <Link href="/admin/settings?tab=profile" className="hover:underline">
                Profil
              </Link>{" "}
              eingetragen.
            </span>
          ) : (
            <span className="text-[var(--color-on-surface-variant)]">
              Gäste können Sie noch nicht erreichen: Im{" "}
              <Link href="/admin/settings?tab=profile" className={LINK}>
                Profil
              </Link>{" "}
              fehlen Telefonnummer und E-Mail-Adresse Ihres Restaurants.
            </span>
          )}
        </li>
        <li
          className="flex items-start gap-2 text-sm leading-snug"
          data-testid="setup-guide-legal"
          data-done={!legalMissing}
        >
          <SmallTick done={!legalMissing} />
          {legalMissing ? (
            <span className="text-[var(--color-on-surface-variant)]">
              Auf Ihrer Buchungsseite {legalPlural ? "fehlen" : "fehlt"} noch {legalMissing}.{" "}
              <Link href={`/admin/booking-page?tab=content&field=${legalField}`} className={LINK}>
                Auf der Buchungsseite eintragen
              </Link>
            </span>
          ) : (
            <span className="text-[var(--color-on-surface-variant)]">
              Impressum und Datenschutzerklärung sind auf der{" "}
              <Link href="/admin/booking-page?tab=content" className="hover:underline">
                Buchungsseite
              </Link>{" "}
              verlinkt.
            </span>
          )}
        </li>
      </ul>
    </div>
  );
}

function SmallTick({ done }: { done: boolean }) {
  return done ? (
    <Check className="mt-0.5 h-4 w-4 flex-shrink-0 text-[var(--color-primary)]" aria-hidden />
  ) : (
    <Circle className="mt-0.5 h-4 w-4 flex-shrink-0 text-[var(--color-outline)]" aria-hidden />
  );
}

/** Shown once the last step is done, until the person moves on. */
function Finished({ state }: { state: State }) {
  const legalMissing = missingLegalLinks(state);
  const legalPlural = !state.hasImprintLink && !state.hasPrivacyLink;
  return (
    <div
      role="status"
      data-testid="setup-guide-done"
      className="flex flex-shrink-0 items-start gap-2 border-b border-[var(--color-surface-container)] bg-[var(--color-surface-container-low)] px-4 py-3 text-sm leading-snug text-[var(--color-on-surface)] sm:px-8"
    >
      <span
        className="mt-px flex h-4 w-4 flex-shrink-0 items-center justify-center rounded-full bg-[var(--color-primary)] motion-safe:animate-[popIn_300ms_ease-out]"
        aria-hidden
      >
        <Check className="h-3 w-3 text-[var(--color-on-primary)]" strokeWidth={3} />
      </span>
      <p>
        {state.bookingPageActive ? (
          <>
            Die Buchungsseite ist eingeschaltet. Gäste können jetzt unter{" "}
            <a
              href={restaurantOrigin(state.slug)}
              target="_blank"
              rel="noopener noreferrer"
              className={cn(LINK, "[overflow-wrap:anywhere]")}
            >
              {state.slug}.platzeo.de
            </a>{" "}
            reservieren.
          </>
        ) : (
          "Öffnungszeiten und Tische sind eingetragen."
        )}
        {legalMissing && (
          <>
            {" "}
            Auf der Seite {legalPlural ? "fehlen" : "fehlt"} noch {legalMissing}:{" "}
            <Link
              href={`/admin/booking-page?tab=content&field=${!state.hasImprintLink ? "impressum-url" : "datenschutz-url"}`}
              className={LINK}
            >
              unter Buchungsseite, „Inhalte &amp; Texte“ eintragen
            </Link>
            .
          </>
        )}
      </p>
    </div>
  );
}
