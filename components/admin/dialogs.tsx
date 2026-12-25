"use client";

/**
 * The dialogs that open over every page of the admin. Their code is as large
 * as a page, so the page comes first: they load once the browser has nothing
 * else to do, or at once when somebody opens one before that.
 */
import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { useAdminStore } from "@/lib/store";

const NewReservationModal = dynamic(
  () => import("@/components/admin/new-reservation-modal").then((m) => m.NewReservationModal),
  { ssr: false },
);
const WalkInModal = dynamic(() => import("@/components/admin/walkin-modal").then((m) => m.WalkInModal), { ssr: false });
const ReservationDetail = dynamic(
  () => import("@/components/admin/reservation-detail").then((m) => m.ReservationDetail),
  { ssr: false },
);

export function AdminDialogs() {
  const { modal } = useAdminStore();
  const [ready, setReady] = useState(false);

  useEffect(() => {
    // Safari has no requestIdleCallback.
    if (!("requestIdleCallback" in window)) {
      const timer = setTimeout(() => setReady(true), 1500);
      return () => clearTimeout(timer);
    }
    const id = window.requestIdleCallback(() => setReady(true), { timeout: 4000 });
    return () => window.cancelIdleCallback(id);
  }, []);

  // Once there they stay: a closed drawer still slides out.
  const [used, setUsed] = useState(false);
  if (!used && modal.type !== "none") setUsed(true);
  if (!ready && !used) return null;
  return (
    <>
      <NewReservationModal />
      <WalkInModal />
      <ReservationDetail />
    </>
  );
}
