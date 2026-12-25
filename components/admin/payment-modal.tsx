"use client";

import { useCallback, useEffect, useState } from "react";
import { Loader2 } from "lucide-react";
import { ErrorLine } from "@/components/admin/error-line";
import { ReservationPayment } from "@/components/admin/reservation-payment";
import { Modal } from "@/components/ui/modal";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api } from "@/lib/api";
import type { PaymentDetail } from "@/lib/payments/summary";

/** The payment of a sign-up or an activity: how it stands, what was accepted, and giving money back. */
export function PaymentModal({ paymentId, title, onClose, onChanged }: { paymentId: string; title: string; onClose: () => void; onChanged: () => void }) {
  const [payment, setPayment] = useState<PaymentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      setPayment((await api.admin.getPayment(paymentId)).payment);
      setError(null);
    } catch (err) {
      setError(adminErrorMessage(err));
    }
  }, [paymentId]);
  useEffect(() => {
    // Sets state after the server has answered.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    void load();
  }, [load]);
  return (
    <Modal open onClose={onClose} title={title} className="max-w-md">
      <ErrorLine>{error}</ErrorLine>
      {payment ? (
        <ReservationPayment
          reservationId=""
          payment={payment}
          upcoming
          alone
          onChanged={async () => {
            await load();
            onChanged();
          }}
        />
      ) : (
        !error && <Loader2 className="w-5 h-5 animate-spin text-[var(--color-on-surface-variant)]" />
      )}
    </Modal>
  );
}
