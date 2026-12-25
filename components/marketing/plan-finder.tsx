"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { ArrowLeft, ArrowRight, Check, X } from "lucide-react";
import { PlatzeoLogo } from "@/components/platzeo-logo";
import { LOYALTY_ADDON, RESERVATION_PACK, TRIAL_DAYS, VAT_INCLUDED } from "@/lib/billing/plans";
import { QUOTA_USED_UP, euro } from "@/lib/billing/plan-texts";
import {
  QUESTIONS,
  explain,
  needsFrom,
  parseAnswers,
  recommend,
  type FinderAnswers,
  type FinderQuestion,
  type Recommendation,
} from "@/lib/billing/plan-finder";
import { primaryButtonClass, textLinkClass } from "./page-shell";

/*
 * One question per screen, the whole screen and no more: header, question,
 * footer in one viewport height, nothing to scroll. Answers and the current
 * question live in the address bar, so the browser's back button goes back
 * one question, a reload keeps the answers and a link can be shared.
 */

const STEP_PARAM = "frage";

type Step = number | "result";

function currentStep(answers: FinderAnswers, requested: string | null): Step {
  const index = QUESTIONS.findIndex((q) => q.id === requested);
  if (index >= 0) return index;
  const open = QUESTIONS.findIndex((q) => answers[q.id] == null);
  return open >= 0 ? open : "result";
}

function navigate(answers: FinderAnswers, step: Step) {
  const params = new URLSearchParams();
  for (const q of QUESTIONS) {
    const value = answers[q.id];
    if (value != null) params.set(q.id, value);
  }
  if (step !== "result") params.set(STEP_PARAM, QUESTIONS[step].id);
  const query = params.toString();
  window.history.pushState(null, "", query ? `?${query}` : window.location.pathname);
}

export function PlanFinder() {
  const params = useSearchParams();
  const answers = parseAnswers((key) => params.get(key));
  const step = currentStep(answers, params.get(STEP_PARAM));

  const headingRef = useRef<HTMLHeadingElement>(null);
  const first = useRef(true);
  useEffect(() => {
    // Screen readers and keyboards start on the new question, not on the
    // button that was pressed and is gone now. Not on the first load.
    if (first.current) {
      first.current = false;
      return;
    }
    headingRef.current?.focus();
  }, [step]);

  function answer(question: FinderQuestion, optionId: string) {
    const next = { ...answers, [question.id]: optionId };
    // The next open question; once all are answered (also after changing one
    // from the result screen) straight to the result.
    navigate(next, currentStep(next, null));
  }

  function back() {
    if (step === "result") navigate(answers, QUESTIONS.length - 1);
    else if (step > 0) navigate(answers, step - 1);
  }

  const progress = step === "result" ? 1 : step / QUESTIONS.length;

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-[var(--color-surface-container-lowest)] font-display text-[1.0625rem] leading-[1.6] text-[var(--color-on-surface-variant)]">
      <header className="marketing-gutter flex h-14 flex-shrink-0 items-center justify-between lg:h-20">
        <Link href="/" aria-label="platzeo Startseite" className="flex min-h-11 items-center">
          <PlatzeoLogo className="h-8 w-auto lg:h-[38px]" />
        </Link>
        <Link
          href="/preise"
          className="-mr-2 flex min-h-11 items-center gap-2 px-2 font-medium transition-opacity hover:opacity-75"
        >
          <span className="hidden sm:inline">Zu den Preisen</span>
          <X className="h-5 w-5" aria-hidden="true" />
          <span className="sr-only sm:hidden">Schließen</span>
        </Link>
      </header>

      <div
        role="progressbar"
        aria-label="Fortschritt"
        aria-valuemin={0}
        aria-valuemax={QUESTIONS.length}
        aria-valuenow={step === "result" ? QUESTIONS.length : step}
        className="h-1 flex-shrink-0 bg-[var(--color-surface-container)]"
      >
        <div
          className="h-full bg-[var(--color-primary)] transition-[width] duration-300 ease-out"
          style={{ width: `${progress * 100}%` }}
        />
      </div>

      {/* Very small screens may still need to scroll inside; nothing else does. */}
      <main id="inhalt" className="marketing-gutter flex min-h-0 flex-1 flex-col overflow-y-auto">
        <div
          key={step}
          className="my-auto w-full py-3 motion-safe:animate-[finder-in_220ms_ease-out] lg:py-10"
        >
          {step === "result" ? (
            <Result
              recommendation={recommend(needsFrom(answers as Required<FinderAnswers>))}
              answers={answers}
              headingRef={headingRef}
            />
          ) : (
            <Question
              question={QUESTIONS[step]}
              selected={answers[QUESTIONS[step].id]}
              onAnswer={(id) => answer(QUESTIONS[step], id)}
              headingRef={headingRef}
            />
          )}
        </div>
      </main>

      <footer className="marketing-gutter flex h-14 flex-shrink-0 items-center justify-between lg:h-20">
        {step === "result" || step > 0 ? (
          <button
            type="button"
            onClick={back}
            className="-ml-2 flex min-h-11 items-center gap-2 px-2 font-bold text-[var(--color-primary)] transition-opacity hover:opacity-75"
          >
            <ArrowLeft className="h-5 w-5" aria-hidden="true" />
            Zurück
          </button>
        ) : (
          <span />
        )}
        {step !== "result" && (
          <span className="text-[0.9375rem]">
            Frage {step + 1} von {QUESTIONS.length}
          </span>
        )}
      </footer>
    </div>
  );
}

function Question({
  question,
  selected,
  onAnswer,
  headingRef,
}: {
  question: FinderQuestion;
  selected: string | undefined;
  onAnswer: (optionId: string) => void;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  // Number keys pick an option, as the labels are short and the list is.
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const n = Number(event.key);
      if (Number.isInteger(n) && n >= 1 && n <= question.options.length) {
        onAnswer(question.options[n - 1].id);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [question, onAnswer]);

  const hintId = `${question.id}-hinweis`;
  return (
    <div className="flex max-w-[640px] flex-col gap-5 lg:gap-8">
      <div className="flex flex-col gap-2 lg:gap-2.5">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-[clamp(1.5rem,6vw,2.5rem)] font-extrabold leading-[1.1] tracking-[-0.028em] text-[var(--color-on-surface)] outline-none"
        >
          {question.title}
        </h1>
        {question.hint && (
          <p id={hintId} className="text-base lg:text-[1.0625rem]">
            {question.hint}
          </p>
        )}
      </div>
      <div
        role="group"
        aria-label={question.title}
        aria-describedby={question.hint ? hintId : undefined}
        className="flex flex-col gap-1.5 lg:gap-2"
      >
        {question.options.map((option) => {
          const isSelected = option.id === selected;
          return (
            <button
              key={option.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onAnswer(option.id)}
              className={`group flex min-h-12 items-center justify-between gap-4 rounded-md px-5 lg:min-h-14 text-left text-lg font-bold transition-colors ${
                isSelected
                  ? "bg-[var(--color-primary)] text-white"
                  : "bg-[var(--color-surface-container-low)] text-[var(--color-on-surface)] hover:bg-[var(--color-surface-container)]"
              }`}
            >
              {option.label}
              {isSelected ? (
                <Check className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
              ) : (
                <ArrowRight
                  className="h-5 w-5 flex-shrink-0 text-[var(--color-primary)] opacity-0 transition-opacity group-hover:opacity-100"
                  aria-hidden="true"
                />
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Result({
  recommendation,
  answers,
  headingRef,
}: {
  recommendation: Recommendation;
  answers: FinderAnswers;
  headingRef: React.RefObject<HTMLHeadingElement | null>;
}) {
  const { best, needs } = recommendation;

  const summary = (
    <p className="text-sm leading-relaxed lg:text-[0.9375rem]">
      Ihre Angaben:{" "}
      {QUESTIONS.map((q, i) => {
        const option = q.options.find((o) => o.id === answers[q.id]);
        return (
          <span key={q.id}>
            {i > 0 && ", "}
            <button
              type="button"
              onClick={() => navigate(answers, i)}
              className={textLinkClass}
              aria-label={`${option?.short ?? ""} ändern`}
            >
              {option?.short}
            </button>
          </span>
        );
      })}
      .
    </p>
  );

  if (!best) {
    return (
      <div className="flex max-w-[640px] flex-col gap-6">
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-[clamp(1.75rem,6vw,2.75rem)] font-extrabold leading-[1.08] tracking-[-0.028em] text-[var(--color-on-surface)] outline-none"
        >
          Für {needs.restaurants == null ? "so viele Restaurants" : "Ihren Betrieb"} machen
          wir Ihnen ein Angebot.
        </h1>
        <p className="lg:text-lg">
          Schreiben Sie uns, wie viele Restaurants Sie haben. Testen können Sie
          trotzdem sofort, {TRIAL_DAYS} Tage lang und ohne Reservierungslimit.
        </p>
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-8">
          <Link href="/support" className={primaryButtonClass}>
            Angebot anfragen
          </Link>
          <Link href="/signup" className={`${textLinkClass} text-lg`}>
            {TRIAL_DAYS} Tage kostenlos testen
          </Link>
        </div>
        {summary}
      </div>
    );
  }

  const { plan } = best;
  const lines = explain(recommendation);
  return (
    <div className="grid grid-cols-1 gap-x-8 gap-y-4 lg:grid-cols-3 lg:items-end lg:gap-y-6">
      <div className="flex flex-col gap-2 lg:col-span-2 lg:gap-4">
        <p className="hidden font-bold text-[var(--color-primary)] lg:block" aria-hidden="true">
          Unsere Empfehlung
        </p>
        <h1
          ref={headingRef}
          tabIndex={-1}
          className="text-[clamp(2.5rem,8vw,4rem)] font-extrabold leading-none tracking-[-0.035em] text-[var(--color-on-surface)] outline-none"
        >
          <span className="sr-only">Unsere Empfehlung: </span>
          {plan.name}
        </h1>
        <p className="max-w-[560px] text-base lg:text-lg">{lines.join(" ")}</p>
      </div>

      <div className="flex flex-col gap-2 lg:gap-3">
        <p className="flex items-baseline gap-2">
          <span className="text-[2.5rem] font-extrabold leading-none tracking-[-0.045em] text-[var(--color-on-surface)] lg:text-[4rem]">
            {euro(best.normalMonthCents)}
          </span>
          <span>im Monat, {VAT_INCLUDED}</span>
        </p>
        <dl className="grid grid-cols-[1fr_auto] gap-x-6 text-[0.9375rem]">
          <dt>Tarif {plan.name}</dt>
          <dd className="text-right">{euro(plan.priceCents)}</dd>
          {best.packsNormalMonth > 0 && (
            <>
              <dt>
                {best.packsNormalMonth} × {RESERVATION_PACK.size} Reservierungen
              </dt>
              <dd className="text-right">
                {euro(best.packsNormalMonth * RESERVATION_PACK.priceCents)}
              </dd>
            </>
          )}
          {needs.loyalty && (
            <>
              <dt>{LOYALTY_ADDON.name}</dt>
              <dd className="text-right">{euro(LOYALTY_ADDON.priceCents)}</dd>
            </>
          )}
        </dl>
        <Link href={`/signup?plan=${plan.id}`} className={`${primaryButtonClass} mt-1`}>
          {TRIAL_DAYS} Tage kostenlos testen
        </Link>
        {/* The first thing to go on short phones; the trial page says it again. */}
        <p className="text-[0.9375rem] [@media(max-height:700px)]:hidden">
          Ohne Reservierungslimit in der Testphase, danach jederzeit wechselbar.
        </p>
      </div>

      <div className="flex flex-col gap-3 lg:col-span-3">
        {plan.reservationQuota != null && (
          <p className="text-sm leading-relaxed lg:text-[0.9375rem] [@media(max-height:700px)]:hidden">{QUOTA_USED_UP}</p>
        )}
        {summary}
      </div>
    </div>
  );
}
