"use client";

import { useEffect, useState } from "react";
import { ErrorLine } from "@/components/admin/error-line";
import { Button } from "@/components/ui/button";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api, type FailedGuestMail } from "@/lib/api";
import { useAdminStore } from "@/lib/store";

/**
 * The line in the reservation drawer when the guest did not get a mail, with
 * the button that sends it again. Renders nothing when every mail arrived.
 *
 * `version` changes when the reservation does: another status or another
 * time can make the missing mail unnecessary.
 */
export function GuestMailFailure({
  reservationId,
  version,
  canResend,
}: {
  reservationId: string;
  version: string;
  canResend: boolean;
}) {
  const { showNotice } = useAdminStore();
  const [failed, setFailed] = useState<FailedGuestMail | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let left = false;
    api.admin
      .getGuestMail(reservationId)
      .then((answer) => {
        if (!left) setFailed(answer.failed);
      })
      // The reservation itself is on the screen; this line is an extra, and
      // the activity log names the mail as well.
      .catch(() => {
        if (!left) setFailed(null);
      });
    return () => {
      left = true;
    };
  }, [reservationId, version]);

  if (!failed) return null;

  async function resend() {
    setBusy(true);
    setError(null);
    try {
      const { state } = await api.admin.resendGuestMail(reservationId);
      if (state === "failed") {
        setError("Die E-Mail wurde wieder abgelehnt.");
        return;
      }
      setFailed(null);
      showNotice({
        text:
          state === "sent"
            ? "E-Mail gesendet."
            : state === "skipped"
              ? "Die Reservierung hat sich geändert, diese E-Mail wird nicht mehr gebraucht."
              : "Der Mailserver ist gerade nicht erreichbar. Die E-Mail wird automatisch gesendet, sobald er wieder antwortet.",
      });
    } catch (err) {
      setError(adminErrorMessage(err));
    } finally {
      setBusy(false);
    }
  }

  const mail = `Die E-Mail „${failed.name}“ an ${failed.address ?? "den Gast"}`;
  return (
    <div className="space-y-3" data-testid="guest-mail-failure">
      <p role="status" className="text-sm font-medium text-[var(--color-error)] [overflow-wrap:anywhere]">
        {failed.reason === "refused"
          ? `${mail} wurde abgelehnt. Bitte prüfen Sie die Adresse.`
          : `${mail} konnte nicht zugestellt werden.`}
      </p>
      <ErrorLine>{error}</ErrorLine>
      {canResend && (
        <Button variant="secondary" className="w-full h-11" disabled={busy} onClick={resend}>
          {busy ? "Wird gesendet…" : "Erneut senden"}
        </Button>
      )}
    </div>
  );
}
