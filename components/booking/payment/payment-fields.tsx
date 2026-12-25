"use client";

/**
 * Stripe's fields for the card, in the look of the booking page. The script
 * is loaded from Stripe when this is shown and not before. What the guest
 * types goes to Stripe only.
 */
import { useEffect, useImperativeHandle, useRef, useState, type Ref } from "react";
import type { Appearance, Stripe, StripeElements } from "@stripe/stripe-js";
import type { BookingLang } from "@/lib/booking-errors";
import type { PaymentKind } from "@/lib/payments/guarantee";
import { cn } from "@/lib/utils";
import { paymentTexts } from "./payment-texts";

export type PaymentFieldsHandle = {
  /** Check what was typed. Answers what is wrong, or null. */
  check(): Promise<string | null>;
  /** Save the card or pay. Answers what went wrong, or null. */
  confirm(clientSecret: string, returnUrl: string): Promise<string | null>;
};

type Loaded = { stripe: Stripe; elements: StripeElements };

function appearance(host: HTMLElement): Appearance {
  const style = getComputedStyle(host);
  const color = (name: string) => style.getPropertyValue(name).trim();
  return {
    theme: "stripe",
    variables: {
      colorPrimary: color("--color-primary-text") || color("--color-primary"),
      colorBackground: color("--color-surface-container-lowest"),
      colorText: color("--color-on-surface"),
      colorTextSecondary: color("--color-on-surface-variant"),
      colorDanger: color("--color-error"),
      // Below 16 px iOS zooms into the page.
      fontSizeBase: "16px",
      spacingUnit: "4px",
      borderRadius: "6px",
    },
    rules: {
      ".Input": { boxShadow: "none", padding: "12px" },
      ".Tab": { boxShadow: "none" },
      ".Label": { fontSize: "14px", fontWeight: "500" },
    },
  };
}

export function PaymentFields({
  ref,
  kind,
  amount,
  stripe: keys,
  lang,
  onReady,
}: {
  ref: Ref<PaymentFieldsHandle>;
  kind: PaymentKind;
  amount: number;
  stripe: { publishableKey: string; account: string };
  lang: BookingLang;
  onReady: (ready: boolean) => void;
}) {
  const t = paymentTexts(lang);
  const host = useRef<HTMLDivElement>(null);
  const loaded = useRef<Loaded | null>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  const [attempt, setAttempt] = useState(0);
  const { publishableKey, account } = keys;
  const tellReady = useRef(onReady);
  useEffect(() => {
    tellReady.current = onReady;
  });

  useEffect(() => {
    let gone = false;
    const show = (next: "loading" | "ready" | "failed") => {
      if (gone) return;
      setState(next);
      tellReady.current(next === "ready");
    };
    async function load() {
      show("loading");
      try {
        // The "pure" entry: the other one loads the script with the page.
        const { loadStripe } = await import("@stripe/stripe-js/pure");
        const stripe = await loadStripe(publishableKey, { stripeAccount: account, locale: lang });
        if (gone || !host.current) return;
        if (!stripe) return show("failed");
        const common = { currency: "eur", paymentMethodTypes: ["card"], appearance: appearance(host.current) };
        const elements =
          kind === "card"
            ? stripe.elements({ mode: "setup", ...common })
            : stripe.elements({ mode: "payment", amount, ...common });
        const field = elements.create("payment", {
          layout: "tabs",
          wallets: { link: "never" },
          // Our own sentence above says what the card is for.
          terms: { card: "never", applePay: "never", googlePay: "never" },
        });
        field.on("ready", () => show("ready"));
        field.on("loaderror", () => show("failed"));
        field.mount(host.current);
        loaded.current = { stripe, elements };
      } catch {
        show("failed");
      }
    }
    void load();
    return () => {
      gone = true;
      loaded.current?.elements.getElement("payment")?.destroy();
      loaded.current = null;
    };
  }, [kind, amount, publishableKey, account, lang, attempt]);

  useImperativeHandle(ref, () => ({
    async check() {
      if (!loaded.current) return t.loadFailed;
      const { error } = await loaded.current.elements.submit();
      return error ? (error.message ?? t.notConfirmed) : null;
    },
    async confirm(clientSecret, returnUrl) {
      if (!loaded.current) return t.loadFailed;
      const { stripe, elements } = loaded.current;
      const options = {
        elements,
        clientSecret,
        // Only a bank that insists sends the guest away and back again.
        confirmParams: { return_url: returnUrl },
        redirect: "if_required" as const,
      };
      const { error } = kind === "card" ? await stripe.confirmSetup(options) : await stripe.confirmPayment(options);
      if (!error) return null;
      return (error.type === "card_error" || error.type === "validation_error") && error.message ? error.message : t.notConfirmed;
    },
  }));

  return (
    <div>
      {state === "loading" && (
        <div aria-hidden="true" className="space-y-4">
          <div className="h-[68px] rounded-md bg-[var(--color-surface-container-low)]" />
          <div className="grid grid-cols-2 gap-3">
            <div className="h-[68px] rounded-md bg-[var(--color-surface-container-low)]" />
            <div className="h-[68px] rounded-md bg-[var(--color-surface-container-low)]" />
          </div>
        </div>
      )}
      {state === "failed" && (
        <p role="alert" className="text-sm text-[var(--color-error)]">
          {t.loadFailed}{" "}
          <button
            type="button"
            onClick={() => setAttempt((n) => n + 1)}
            className="underline text-[var(--color-primary-text)] pointer-coarse:min-h-11"
          >
            {t.retry}
          </button>
        </p>
      )}
      {/* Mounted while it loads, or Stripe never says that it is ready. */}
      <div ref={host} data-testid="payment-fields" className={cn(state !== "ready" && "h-0 overflow-hidden")} />
    </div>
  );
}
