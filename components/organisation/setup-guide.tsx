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

/** The guide's steps: the four of setup.ts, plus the address of a signup. */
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
  imprint: {
    name: "Impressum",
    open: "Impressum eintragen",
    done: "Ein Impressum ist eingetragen",
    why: "Gäste müssen sehen können, wer die Buchungsseite anbietet. Tragen Sie den Link zu Ihrem eigenen Impressum ein oder die Angaben, aus denen Platzeo Ihr Impressum erstellt.",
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
  imprint: { open: "/admin/booking-page?tab=content&field=impressum-legal-name", done: "/admin/booking-page?tab=content&field=impressum-url" },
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
  // The step opened in the stepper; null follows the step to do next.
  const [viewing, setViewing] = useState<GuideStepId | null>(null);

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
    if (!before.hasImprint && state.hasImprint) ticked.push("imprint");
    if (!before.bookingPageActive && state.bookingPageActive) ticked.push("bookingPage");
    if (ticked.length > 0) {
      setJustDone((done) => new Set([...done, ...ticked]));
      setAnnouncement(ticked.map((id) => STEP_TEXT[id].done).join(". ") + ".");
      // A step done: the stepper moves on to the next one.
      setViewing(null);
    }
    // The banner about the address is drawn by the server layout.
    if (ticked.includes("email")) router.refresh();
    if (before.steps && !state.steps) setFinished(state);
  }, [state, router]);

  // The confirmation stays until the person moves on.
  useEffect(() => setFinished(null), [pathname]);

  if (!maySetUp || !restaurantId) return null;

  if (finished) return <Finished state={finished} />;

  // A restaurant that went live before an Impressum was needed stays live;
  // it is asked for one here (M-015). Not hidden with the guide.
  const imprintNotice =
    state && (state.status === "active" || state.status === "trial") && !state.hasImprint ? <ImprintNotice /> : null;
  const steps = state?.steps ?? null;
  if (!state || !steps || hidden) return imprintNotice;

  const awaitsEmail = state.emailVerified === false;
  const list: Array<{ id: GuideStepId; done: boolean }> = [
    ...(askedForEmail || awaitsEmail ? [{ id: "email" as const, done: !awaitsEmail }] : []),
    ...steps,
  ];
  const openCount = list.filter((s) => !s.done).length;
  // The Impressum is a step of its own for a restaurant in setup only.
  const imprintDone = state.hasImprint || state.status !== "setup";
  const prerequisitesDone = state.hasHours && state.hasTables && imprintDone;
  const legalMissing = missingLegalLinks({ hasImprintLink: state.hasImprint, hasPrivacyLink: state.hasPrivacyLink });
  const legalPlural = !state.hasImprint && !state.hasPrivacyLink;
  // The step to do next. The switch waits for the others, so while it does,
  // the next one is the first open step that can be done now.
  const current = list.find((s) => !s.done && (s.id !== "bookingPage" || (prerequisitesDone && !awaitsEmail)))?.id;
  // The one step whose text and button are shown.
  const shown =
    list.find((s) => s.id === viewing) ?? list.find((s) => s.id === current) ?? list.find((s) => !s.done) ?? list[0];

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
      return "Möglich, sobald Öffnungszeiten, Tische und ein Impressum eingetragen sind und Sie Ihre E-Mail-Adresse bestätigt haben.";
    }
    if (awaitsEmail) return "Möglich, sobald Sie Ihre E-Mail-Adresse mit dem Link aus unserer E-Mail bestätigt haben.";
    if (!prerequisitesDone) return "Möglich, sobald Öffnungszeiten, Tische und ein Impressum eingetragen sind.";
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
    if (id === "email") {
      if (done) return null;
      return (
        <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <button type="button" onClick={resendMail} disabled={mail !== "idle"} className={PRIMARY_ACTION}>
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
      <Link href={href.open} className={PRIMARY_ACTION}>
        {text.open}
      </Link>
    );
  }

  const doneCount = list.length - openCount;

  return (
    <>
    {imprintNotice}
    <section
      aria-labelledby="setup-guide-heading"
      data-testid="setup-guide"
      className="flex-shrink-0 border-b border-[var(--color-surface-container)] bg-[var(--color-surface-container-low)] px-4 py-4 sm:px-8"
    >
      {/* A narrow column: on a wide screen the eye goes down one list
          instead of across three. */}
      <div className="max-w-3xl">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-1">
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

        {!collapsed && (
          <div id="setup-guide-steps">
            {mayConnect && <AssistantPanel state={state} onChoose={chooseMethod} />}
            {/* The steps as a row of names; one of them is open below. */}
            <ol aria-label="Schritte bis zur Buchungsseite" className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 sm:gap-x-3">
              {list.map((step, index) => {
                const open = step.id === shown.id;
                return (
                  <li
                    key={step.id}
                    data-step={step.id}
                    data-done={step.done}
                    aria-current={step.id === current ? "step" : undefined}
                    className="flex items-center gap-3"
                  >
                    {index > 0 && <span className="hidden h-px w-8 bg-[var(--color-outline)] opacity-40 sm:block" aria-hidden />}
                    <button
                      type="button"
                      onClick={() => setViewing(step.id)}
                      aria-pressed={open}
                      aria-controls="setup-guide-step"
                      className={cn(
                        "flex cursor-pointer items-center gap-1.5 text-sm",
                        open
                          ? "font-medium text-[var(--color-on-surface)]"
                          : "text-[var(--color-on-surface-variant)] hover:text-[var(--color-on-surface)]",
                        TOUCH_TARGET,
                      )}
                    >
                      <StepIcon done={step.done} current={open} animate={justDone.has(step.id)} />
                      {STEP_TEXT[step.id].name}
                    </button>
                  </li>
                );
              })}
            </ol>

            <div id="setup-guide-step" data-testid="setup-guide-step" className="mt-3 pl-[22px]">
              <p className="text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
                {description(shown.id, shown.done)}
              </p>
              <div className="mt-3">{action(shown.id, shown.done)}</div>

              {error && (
                <p role="alert" className="mt-3 text-sm text-[var(--color-error)]">
                  {error}
                </p>
              )}

              {/* The assistant fills in hours and tables, so it is offered there. */}
              {mayConnect && !shown.done && (shown.id === "hours" || shown.id === "tables") && (
                <AssistantOffer state={state} onChoose={chooseMethod} />
              )}

              {/* What guests expect on the booking page, asked for where it is switched on. */}
              {shown.id === "bookingPage" && !shown.done && (
                <Recommended state={state} legalMissing={legalMissing} legalPlural={legalPlural} />
              )}
            </div>
          </div>
        )}
      </div>
    </section>
    </>
  );
}

/**
 * For a restaurant that is in operation without an Impressum (it went live
 * before one was needed, or the link and the facts were removed since): it
 * stays online, and this asks for the Impressum above every admin page.
 */
function ImprintNotice() {
  return (
    // A standing note, not a live region: it does not announce a change, and
    // pages that show their own status message keep the only one.
    <div
      data-testid="imprint-notice"
      className="flex-shrink-0 border-b border-[var(--color-surface-container)] bg-[var(--color-surface-container-low)] px-4 py-3 text-sm leading-snug text-[var(--color-on-surface)] sm:px-8"
    >
      <p className="max-w-3xl">
        Ihre Buchungsseite hat noch kein Impressum. Gäste müssen sehen können, wer die Seite anbietet: Tragen Sie den
        Link zu Ihrem eigenen Impressum ein oder die Angaben, aus denen Platzeo es erstellt. Ohne Impressum lässt sich
        die Buchungsseite nicht wieder einschalten, wenn sie einmal ausgeschaltet ist.{" "}
        <Link href="/admin/booking-page?tab=content&field=impressum-legal-name" className={LINK}>
          Impressum eintragen
        </Link>
      </p>
    </div>
  );
}

/**
 * Once an AI assistant is chosen or connected (MCP server, lib/mcp): how to
 * connect it and whether it is. Above the steps, which stay and are ticked
 * as the assistant works.
 */
function AssistantPanel({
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

  return null;
}

/**
 * For a restaurant in setup, under the hours and tables steps: the other way
 * to do them, in a conversation with an AI assistant. One quiet line, so the
 * step's button stays the obvious way in; gone once the person chose.
 */
function AssistantOffer({
  state,
  onChoose,
}: {
  state: State;
  onChoose: (method: "self" | "assistant") => void;
}) {
  if (state.assistant || state.setupMethod || state.status !== "setup") return null;
  return (
    <p data-testid="setup-choice" className="mt-4 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
      Oder lassen Sie Claude, ChatGPT oder einen anderen KI-Assistenten das im Gespräch eintragen.{" "}
      <button type="button" onClick={() => onChoose("assistant")} className={cn(LINK, "cursor-pointer")}>
        Mit KI-Assistent einrichten
      </button>
    </p>
  );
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
 * the profile and the two legal links of the booking page. Only what is
 * missing, each with a link to its field.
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
  if (state.hasContact && !legalMissing) return null;
  // The field to start with: the first of the two that is missing.
  const legalField = !state.hasImprint ? "impressum-url" : "datenschutz-url";
  return (
    <div className="mt-4 text-sm leading-relaxed text-[var(--color-on-surface-variant)]">
      <p>Empfohlen, aber kein Muss für den Start:</p>
      <ul aria-label="Empfohlen" className="mt-1 list-disc space-y-1 pl-5">
        {!state.hasContact && (
          <li>
            Telefonnummer und E-Mail-Adresse, unter denen Gäste Sie erreichen.{" "}
            <Link href="/admin/settings?tab=profile" className={LINK}>
              Im Profil eintragen
            </Link>
          </li>
        )}
        {legalMissing && (
          <li data-testid="setup-guide-legal">
            Auf Ihrer Buchungsseite {legalPlural ? "fehlen" : "fehlt"} noch {legalMissing}.{" "}
            <Link href={`/admin/booking-page?tab=content&field=${legalField}`} className={LINK}>
              Auf der Buchungsseite eintragen
            </Link>
          </li>
        )}
      </ul>
    </div>
  );
}

/** Shown once the last step is done, until the person moves on. */
function Finished({ state }: { state: State }) {
  const legalMissing = missingLegalLinks({ hasImprintLink: state.hasImprint, hasPrivacyLink: state.hasPrivacyLink });
  const legalPlural = !state.hasImprint && !state.hasPrivacyLink;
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
              href={`/admin/booking-page?tab=content&field=${!state.hasImprint ? "impressum-url" : "datenschutz-url"}`}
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
