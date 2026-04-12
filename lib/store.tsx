"use client";

import { createContext, useContext, useState, useCallback } from "react";
import { mockReservations, mockTables } from "./mock-data";
import type { Reservation, Table, ReservationStatus, TableStatus } from "./types";

/* ── Modal state ─────────────────────────────────────────────────── */
export type ModalState =
  | { type: "none" }
  | { type: "new-reservation" }
  | { type: "reservation-detail"; reservationId: string };

/* ── Store shape ─────────────────────────────────────────────────── */
interface AdminStore {
  reservations: Reservation[];
  tables: Table[];
  modal: ModalState;
  openNewReservation: () => void;
  openReservationDetail: (id: string) => void;
  closeModal: () => void;
  addReservation: (data: NewReservationData) => void;
  updateReservationStatus: (id: string, status: ReservationStatus) => void;
  updateTableStatus: (id: string, status: TableStatus) => void;
}

export interface NewReservationData {
  date: string;
  time: string;
  partySize: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  tableId?: string;
  source: "online" | "phone" | "walkin" | "google" | "api";
  occasion?: string;
  notes?: string;
  status: ReservationStatus;
}

/* ── Context ─────────────────────────────────────────────────────── */
const AdminContext = createContext<AdminStore | null>(null);

export function AdminProvider({ children }: { children: React.ReactNode }) {
  const [reservations, setReservations] = useState<Reservation[]>(mockReservations);
  const [tables, setTables] = useState<Table[]>(mockTables);
  const [modal, setModal] = useState<ModalState>({ type: "none" });

  const openNewReservation = useCallback(() => setModal({ type: "new-reservation" }), []);
  const openReservationDetail = useCallback(
    (id: string) => setModal({ type: "reservation-detail", reservationId: id }),
    []
  );
  const closeModal = useCallback(() => setModal({ type: "none" }), []);

  const addReservation = useCallback(
    (data: NewReservationData) => {
      const id = `rv${Date.now()}`;
      const guestId = `g${Date.now()}`;
      const newRes: Reservation = {
        id,
        restaurantId: "r1",
        guestId,
        guest: {
          id: guestId,
          firstName: data.firstName,
          lastName: data.lastName,
          email: data.email,
          phone: data.phone,
          noShowCount: 0,
        },
        date: data.date,
        time: data.time,
        partySize: data.partySize,
        durationMinutes: 90,
        tableId: data.tableId,
        status: data.status,
        source: data.source,
        occasion: data.occasion || undefined,
        notes: data.notes || undefined,
        createdAt: new Date().toISOString(),
      };

      // Attach table object
      setTables((prev) => {
        const table = prev.find((t) => t.id === data.tableId);
        newRes.table = table;
        // If a table is assigned, mark it reserved
        if (data.tableId) {
          return prev.map((t) =>
            t.id === data.tableId ? { ...t, status: "reserved" as TableStatus } : t
          );
        }
        return prev;
      });

      setReservations((prev) => [...prev, newRes]);
      closeModal();
    },
    [closeModal]
  );

  const updateReservationStatus = useCallback(
    (id: string, newStatus: ReservationStatus) => {
      setReservations((prev) => {
        const res = prev.find((r) => r.id === id);
        if (res?.tableId) {
          if (newStatus === "seated") {
            setTables((t) =>
              t.map((tbl) =>
                tbl.id === res.tableId ? { ...tbl, status: "occupied" as TableStatus } : tbl
              )
            );
          } else if (["cancelled", "no_show", "completed"].includes(newStatus)) {
            setTables((t) =>
              t.map((tbl) =>
                tbl.id === res.tableId ? { ...tbl, status: "free" as TableStatus } : tbl
              )
            );
          }
        }
        return prev.map((r) => (r.id === id ? { ...r, status: newStatus } : r));
      });
    },
    []
  );

  const updateTableStatus = useCallback((id: string, status: TableStatus) => {
    setTables((prev) => prev.map((t) => (t.id === id ? { ...t, status } : t)));
  }, []);

  return (
    <AdminContext.Provider
      value={{
        reservations,
        tables,
        modal,
        openNewReservation,
        openReservationDetail,
        closeModal,
        addReservation,
        updateReservationStatus,
        updateTableStatus,
      }}
    >
      {children}
    </AdminContext.Provider>
  );
}

export function useAdminStore() {
  const ctx = useContext(AdminContext);
  if (!ctx) throw new Error("useAdminStore must be used within AdminProvider");
  return ctx;
}
