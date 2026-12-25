"use client";

import { useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Modal } from "@/components/ui/modal";
import { useAccess } from "@/components/access-provider";
import { useAsyncAction } from "@/components/admin/use-async-action";
import { api, ApiError } from "@/lib/api";
import type { AccountView } from "@/lib/payments/account";
import { accountLine } from "@/lib/payments/account-state";
import { readableError } from "./save-helpers";

/** Shown to nobody: it keeps the room until the answer is there, or "Speichern" below moves away under the finger. */
const EXPECTED: Record<"off" | "none" | "unusable" | "ready", AccountView> = {
  off: { state: "none", line: accountLine(null), canDisconnect: false, smallBusiness: false },
  none: { state: "none", line: accountLine(null), canDisconnect: false, smallBusiness: false },
  // The tallest of its states: two lines and two buttons.
  unusable: { state: "missing", line: "Stripe braucht noch: Bankverbindung, ein Ausweisfoto und das Geburtsdatum.", canDisconnect: false, smallBusiness: false },
  ready: { state: "ready", line: "…", canDisconnect: true, smallBusiness: false },
};

/**
 * The Stripe account guests pay to, in one line with its next step, below the
 * choice for no-show protection. Only the owner of the organisation can do
 * something about it; everybody else reads why the choice is not there.
 */
export function PaymentAccount({ state, feesNamed }: { state: "off" | "none" | "unusable" | "ready"; /** What it costs stands above already. */ feesNamed: boolean }) {
  const { canAccount, overview } = useAccess();
  // In a restaurant of the own organisation, not in one the person only works for.
  const mayAsk = canAccount("org.payments.manage") && overview.via === "organisation";
  const [known, setAccount] = useState<AccountView | null>(null);
  const [failed, setFailed] = useState(false);
  const [absent, setAbsent] = useState(false);
  /** What the placeholder took: a shorter answer gives nothing back. */
  const [room, setRoom] = useState(0);
  const [asking, setAsking] = useState(false);
  const go = useAsyncAction();
  const loading = !known && !failed;
  const account = loading ? EXPECTED[state] : known;

  async function open(action: "setup" | "dashboard") {
    await go.run(async () => {
      try {
        window.location.assign((await api.admin.openPaymentAccount(action)).url);
      } catch (err) {
        throw new Error(readableError(err, "Stripe konnte nicht geöffnet werden."));
      }
    }, action);
  }

  async function saveSmallBusiness(smallBusiness: boolean) {
    await go.run(async () => {
      try {
        await api.admin.setSmallBusiness(smallBusiness);
        setAccount((now) => now && { ...now, smallBusiness });
      } catch (err) {
        throw new Error(readableError(err, "Das konnte nicht gespeichert werden."));
      }
    }, "vat");
  }

  useEffect(() => {
    if (!mayAsk) return;
    // Stripe sends the owner back here; "refresh" means that its link was too old.
    const query = new URLSearchParams(window.location.search);
    const back = query.get("stripe");
    if (back) {
      query.delete("stripe");
      window.history.replaceState(null, "", `${window.location.pathname}?${query}`);
      document.getElementById("stripe-konto")?.scrollIntoView();
    }
    api.admin
      .getPaymentAccount()
      .then((view) => {
        setRoom(document.getElementById("stripe-konto")?.offsetHeight ?? 0);
        setAccount(view);
        if (back === "refresh") void open("setup");
      })
      // Not set up on this server: nothing to show.
      .catch((err: unknown) => (err instanceof ApiError && err.code === "PAYMENTS_NOT_CONFIGURED" ? setAbsent(true) : setFailed(true)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mayAsk]);

  if (!mayAsk) {
    if (state === "ready") return null;
    return (
      <p className="text-sm text-[var(--color-on-surface-variant)]">
        {state === "none"
          ? "Dafür braucht es ein Stripe-Konto. Einrichten kann es der Inhaber der Organisation."
          : "Das Stripe-Konto kann gerade keine Zahlungen annehmen. Der Inhaber der Organisation sieht hier, was fehlt."}
      </p>
    );
  }
  if (absent) return null;

  const setup = account && ["none", "cut_off", "started", "missing", "no_payouts"].includes(account.state);
  return (
    <div id="stripe-konto" className={`space-y-3 scroll-mt-6 ${loading ? "invisible" : ""}`} style={{ minHeight: room }} aria-busy={loading}>
      {!account ? (
        <p role="alert" className="text-sm text-[var(--color-error)]">
          Der Stand Ihres Stripe-Kontos konnte nicht geladen werden. Bitte laden Sie die Seite neu.
        </p>
      ) : (
        <>
          <p className="text-sm text-[var(--color-on-surface)]" data-testid="payment-account-state">{account.line}</p>
          {account.state === "none" && !feesNamed && (
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              Eine hinterlegte Karte kostet nichts. Auf eingezogene Beträge fallen 1,5 % Platzeo-Gebühr und die Gebühren von Stripe an.
            </p>
          )}
          {go.error && <p role="alert" className="text-sm text-[var(--color-error)]">{go.error}</p>}
          <div className="flex flex-wrap items-center gap-2">
            {setup && (
              <Button onClick={() => void open("setup")} disabled={go.pending} className="max-sm:h-11">
                {go.pending && <Loader2 className="w-4 h-4 animate-spin" />}
                {account.state === "none" || account.state === "cut_off" ? "Stripe-Konto einrichten" : "Bei Stripe fortsetzen"}
              </Button>
            )}
            {!["none", "cut_off", "started"].includes(account.state) && (
              <Button variant="secondary" onClick={() => void open("dashboard")} disabled={go.pending} className="max-sm:h-11">
                Bei Stripe ansehen
              </Button>
            )}
            {account.canDisconnect && (
              <Button variant="tertiary" onClick={() => setAsking(true)} disabled={go.pending} className="max-sm:h-11">
                Trennen
              </Button>
            )}
          </div>
          {account.state !== "none" && (
            <label className="flex items-start gap-2 text-sm text-[var(--color-on-surface)] cursor-pointer py-2 pointer-coarse:min-h-11">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={account.smallBusiness}
                disabled={go.pending}
                onChange={(e) => void saveSmallBusiness(e.target.checked)}
              />
              <span>Kleinunternehmer nach §&nbsp;19 UStG, keine Umsatzsteuer</span>
            </label>
          )}
        </>
      )}

      <Modal open={asking} onClose={() => setAsking(false)} title="Stripe-Konto trennen?" className="max-w-md">
        <p className="text-sm text-[var(--color-on-surface)] leading-relaxed">
          Gäste können dann keine Karte mehr hinterlegen und nichts mehr anzahlen, in keinem Ihrer Restaurants. Ihr Konto
          bei Stripe bleibt bestehen, und Sie können es wieder verbinden.
        </p>
        <div className="mt-6 flex flex-wrap justify-end gap-3">
          <Button variant="secondary" onClick={() => setAsking(false)}>Abbrechen</Button>
          <Button
            variant="destructive"
            disabled={go.pending}
            onClick={() =>
              void go.run(async () => {
                try {
                  await api.admin.disconnectPaymentAccount();
                  setAccount(await api.admin.getPaymentAccount());
                } catch (err) {
                  throw new Error(readableError(err, "Das Stripe-Konto konnte nicht getrennt werden."));
                } finally {
                  setAsking(false);
                }
              }, "disconnect")
            }
          >
            Trennen
          </Button>
        </div>
      </Modal>
    </div>
  );
}
