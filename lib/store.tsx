"use client";

import {
  createContext,
  useContext,
  useState,
  useCallback,
  useEffect,
  useRef,
} from "react";
import type {
  Reservation,
  Table,
  Area,
  FloorPlanElement,
  ReservationStatus,
  TableStatus,
} from "./types";
import { api } from "./api";
import { localDateStr } from "./utils";

/* ── Modal state ─────────────────────────────────────────────────── */
export type ModalState =
  | { type: "none" }
  | { type: "new-reservation"; walkIn?: boolean }
  | { type: "reservation-detail"; reservationId: string }
  | { type: "table-form"; table?: Table }
  | { type: "delete-table"; tableId: string; tableName: string };

/* ── New reservation input ───────────────────────────────────────── */
export interface NewReservationData {
  date: string;
  time: string;
  partySize: number;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  tableId?: string;
  combinedTableIds?: string[];
  source: "online" | "phone" | "walkin" | "google" | "api";
  occasion?: string;
  notes?: string;
  status: ReservationStatus;
}

/* ── Store shape ─────────────────────────────────────────────────── */
interface AdminStore {
  reservations: Reservation[];
  tables: Table[];
  areas: Area[];
  restaurant: any | null;
  loading: boolean;
  error: string | null;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  modal: ModalState;
  openNewReservation: () => void;
  openNewWalkin: () => void;
  openReservationDetail: (id: string) => void;
  openTableForm: (table?: Table) => void;
  openDeleteTable: (id: string, name: string) => void;
  closeModal: () => void;
  addReservation: (data: NewReservationData) => Promise<void>;
  updateReservationStatus: (
    id: string,
    status: ReservationStatus,
  ) => Promise<void>;
  updateTableStatus: (id: string, status: TableStatus) => Promise<void>;
  createTable: (data: Record<string, unknown>) => Promise<void>;
  updateTable: (id: string, data: Record<string, unknown>) => Promise<void>;
  updateTablePosition: (
    id: string,
    posX: number,
    posY: number,
  ) => Promise<void>;
  deleteTable: (id: string) => Promise<void>;
  createArea: (data: Record<string, unknown>) => Promise<void>;
  updateArea: (id: string, data: Record<string, unknown>) => Promise<void>;
  deleteArea: (id: string) => Promise<string | null>;
  refetchAreas: () => Promise<void>;
  refetchTables: () => Promise<void>;
  floorPlanElements: FloorPlanElement[];
  updateFloorPlanElements: (elements: FloorPlanElement[]) => Promise<void>;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
}

/* ── Context ─────────────────────────────────────────────────────── */
const AdminContext = createContext<AdminStore | null>(null);

function toDateStr(d: Date = new Date()) {
  return localDateStr(d);
}

/** Truncate "HH:MM:SS" → "HH:MM" */
function fmtTime(t: string) {
  return (t || "").slice(0, 5);
}

function mapTable(apiTable: any, areaMap: Map<string, string>): Table {
  return {
    id: apiTable.id,
    restaurantId: apiTable.restaurantId,
    name: apiTable.name,
    areaId: apiTable.areaId || null,
    area: apiTable.area?.name || areaMap.get(apiTable.areaId) || "",
    minCapacity: apiTable.minCapacity,
    maxCapacity: apiTable.maxCapacity,
    isOnlineBookable: apiTable.isOnlineBookable,
    isCombinable: apiTable.isCombinable,
    status: apiTable.status,
    tags: apiTable.tags || [],
    posX: apiTable.posX ?? null,
    posY: apiTable.posY ?? null,
    rotation: apiTable.rotation ?? 0,
    shape: apiTable.shape ?? "rect",
    size: apiTable.size ?? "md",
    floorWidth: apiTable.floorWidth ?? null,
    floorHeight: apiTable.floorHeight ?? null,
    seatLayout: apiTable.seatLayout ?? null,
    combinableWith: apiTable.combinableWith || [],
    combiSeatsLost: apiTable.combiSeatsLost || {},
  };
}

function mapReservation(
  apiRes: any,
  areaMap: Map<string, string>,
): Reservation {
  return {
    id: apiRes.id,
    restaurantId: apiRes.restaurantId,
    guestId: apiRes.guestId,
    guest: apiRes.guest || {
      id: "",
      firstName: "",
      lastName: "",
      email: "",
      phone: "",
      noShowCount: 0,
    },
    date: apiRes.date,
    time: fmtTime(apiRes.time),
    partySize: apiRes.partySize,
    durationMinutes: apiRes.durationMinutes,
    tableId: apiRes.tableId || undefined,
    table: apiRes.table ? mapTable(apiRes.table, areaMap) : undefined,
    status: apiRes.status,
    occasion: apiRes.occasion || undefined,
    notes: apiRes.notes || undefined,
    source: apiRes.source,
    createdAt: apiRes.createdAt,
  };
}

export function AdminProvider({ children }: { children: React.ReactNode }) {
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [restaurant, setRestaurant] = useState<any>(null);
  const [floorPlanElements, setFloorPlanElements] = useState<FloorPlanElement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedDate, setSelectedDateRaw] = useState(toDateStr());
  const [modal, setModal] = useState<ModalState>({ type: "none" });
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const areaMapRef = useRef(new Map<string, string>());

  // ── Initial load: restaurant + areas + tables ────────────────────
  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        const [restaurantData, areasData, tablesData] = await Promise.all([
          api.admin.getRestaurant(),
          api.admin.getAreas(),
          api.admin.getTables(),
        ]);
        if (cancelled) return;

        setRestaurant(restaurantData);
        setFloorPlanElements(restaurantData?.floorPlanElements || []);

        const areaMap = new Map<string, string>();
        (areasData || []).forEach((a: any) => areaMap.set(a.id, a.name));
        areaMapRef.current = areaMap;
        setAreas(
          (areasData || []).map((a: any) => ({
            id: a.id,
            restaurantId: a.restaurantId,
            name: a.name,
            isActive: a.isActive,
            isOnlineBookable: a.isOnlineBookable,
          })),
        );

        setTables((tablesData || []).map((t: any) => mapTable(t, areaMap)));
      } catch (err: any) {
        if (!cancelled) setError(err.message || "Failed to load data");
      }
    }
    init();
    return () => {
      cancelled = true;
    };
  }, []);

  // ── Fetch reservations when selectedDate changes ─────────────────
  useEffect(() => {
    let cancelled = false;
    async function fetchRes() {
      setLoading(true);
      setError(null);
      try {
        const data = await api.admin.getReservations(selectedDate);
        if (!cancelled) {
          setReservations(
            (data || []).map((r: any) => mapReservation(r, areaMapRef.current)),
          );
        }
      } catch (err: any) {
        if (!cancelled) setError(err.message || "Failed to load reservations");
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    fetchRes();
    return () => {
      cancelled = true;
    };
  }, [selectedDate]);

  // ── Helpers to refetch after mutations ────────────────────────────
  const refetchReservations = useCallback(async () => {
    try {
      const data = await api.admin.getReservations(selectedDate);
      setReservations(
        (data || []).map((r: any) => mapReservation(r, areaMapRef.current)),
      );
    } catch {
      /* silent - stale data is acceptable briefly */
    }
  }, [selectedDate]);

  const refetchTables = useCallback(async () => {
    try {
      const data = await api.admin.getTables();
      setTables((data || []).map((t: any) => mapTable(t, areaMapRef.current)));
    } catch {
      /* silent */
    }
  }, []);

  // ── Date setter ──────────────────────────────────────────────────
  const setSelectedDate = useCallback((date: string) => {
    setSelectedDateRaw(date);
  }, []);

  const refetchAreas = useCallback(async () => {
    try {
      const areasData = await api.admin.getAreas();
      const areaMap = new Map<string, string>();
      (areasData || []).forEach((a: any) => areaMap.set(a.id, a.name));
      areaMapRef.current = areaMap;
      setAreas(
        (areasData || []).map((a: any) => ({
          id: a.id,
          restaurantId: a.restaurantId,
          name: a.name,
          isActive: a.isActive,
          isOnlineBookable: a.isOnlineBookable,
        })),
      );
    } catch {
      /* silent */
    }
  }, []);

  // ── Modal actions ────────────────────────────────────────────────
  const openNewReservation = useCallback(
    () => setModal({ type: "new-reservation" }),
    [],
  );
  const openNewWalkin = useCallback(
    () => setModal({ type: "new-reservation", walkIn: true }),
    [],
  );
  const openReservationDetail = useCallback(
    (id: string) => setModal({ type: "reservation-detail", reservationId: id }),
    [],
  );
  const openTableForm = useCallback(
    (table?: Table) => setModal({ type: "table-form", table }),
    [],
  );
  const openDeleteTable = useCallback(
    (id: string, name: string) =>
      setModal({ type: "delete-table", tableId: id, tableName: name }),
    [],
  );
  const closeModal = useCallback(() => setModal({ type: "none" }), []);

  // ── Mutation: add reservation ────────────────────────────────────
  const addReservation = useCallback(
    async (data: NewReservationData) => {
      await api.admin.createReservation({
        date: data.date,
        time: data.time,
        partySize: data.partySize,
        guestEmail: data.email,
        guestFirstName: data.firstName,
        guestLastName: data.lastName,
        guestPhone: data.phone,
        tableId: data.tableId || undefined,
        combinedTableIds: data.combinedTableIds,
        source: data.source,
        occasion: data.occasion || undefined,
        notes: data.notes || undefined,
        status: data.status,
      });
      await Promise.all([refetchReservations(), refetchTables()]);
      closeModal();
    },
    [refetchReservations, refetchTables, closeModal],
  );

  // ── Mutation: update reservation status ──────────────────────────
  const updateReservationStatus = useCallback(
    async (id: string, newStatus: ReservationStatus) => {
      await api.admin.updateReservation(id, { status: newStatus });
      await Promise.all([refetchReservations(), refetchTables()]);
    },
    [refetchReservations, refetchTables],
  );

  // ── Mutation: update table status ────────────────────────────────
  const updateTableStatus = useCallback(
    async (id: string, status: TableStatus) => {
      await api.admin.updateTable(id, { status });
      await refetchTables();
    },
    [refetchTables],
  );

  // ── Mutation: create table ──────────────────────────────────────
  const createTable = useCallback(
    async (data: Record<string, unknown>) => {
      await api.admin.createTable(data);
      await refetchTables();
      closeModal();
    },
    [refetchTables, closeModal],
  );

  // ── Mutation: update table ──────────────────────────────────────
  const updateTable = useCallback(
    async (id: string, data: Record<string, unknown>) => {
      await api.admin.updateTable(id, data);
      await refetchTables();
      closeModal();
    },
    [refetchTables, closeModal],
  );

  // ── Mutation: update table position (floor plan drag) ──────────
  const updateTablePosition = useCallback(
    async (id: string, posX: number, posY: number) => {
      // Optimistic update
      setTables((prev) =>
        prev.map((t) => (t.id === id ? { ...t, posX, posY } : t)),
      );
      try {
        await api.admin.updateTable(id, { posX, posY });
      } catch {
        // Revert on failure
        await refetchTables();
      }
    },
    [refetchTables],
  );

  // ── Mutation: delete table ──────────────────────────────────────
  const deleteTable = useCallback(
    async (id: string) => {
      await api.admin.deleteTable(id);
      await refetchTables();
      closeModal();
    },
    [refetchTables, closeModal],
  );

  // ── Mutation: create area ───────────────────────────────────────
  const createArea = useCallback(
    async (data: Record<string, unknown>) => {
      await api.admin.createArea(data);
      await refetchAreas();
    },
    [refetchAreas],
  );

  // ── Mutation: update area ───────────────────────────────────────
  const updateArea = useCallback(
    async (id: string, data: Record<string, unknown>) => {
      await api.admin.updateArea(id, data);
      await refetchAreas();
    },
    [refetchAreas],
  );

  // ── Mutation: update floor plan elements ─────────────────────────
  const updateFloorPlanElements = useCallback(
    async (elements: FloorPlanElement[]) => {
      setFloorPlanElements(elements);
      try {
        await api.admin.updateRestaurant({ floorPlanElements: elements });
      } catch {
        // Revert on failure
        setFloorPlanElements(restaurant?.floorPlanElements || []);
      }
    },
    [restaurant],
  );

  // ── Mutation: delete area ───────────────────────────────────────
  const deleteArea = useCallback(
    async (id: string): Promise<string | null> => {
      try {
        await api.admin.deleteArea(id);
        await Promise.all([refetchAreas(), refetchTables()]);
        return null;
      } catch (err: any) {
        return err.message || "Fehler beim Löschen";
      }
    },
    [refetchAreas, refetchTables],
  );

  return (
    <AdminContext.Provider
      value={{
        reservations,
        tables,
        areas,
        restaurant,
        loading,
        error,
        selectedDate,
        setSelectedDate,
        modal,
        openNewReservation,
        openNewWalkin,
        openReservationDetail,
        openTableForm,
        openDeleteTable,
        closeModal,
        addReservation,
        updateReservationStatus,
        updateTableStatus,
        createTable,
        updateTable,
        updateTablePosition,
        deleteTable,
        createArea,
        updateArea,
        deleteArea,
        refetchAreas,
        refetchTables,
        floorPlanElements,
        updateFloorPlanElements,
        sidebarOpen,
        setSidebarOpen,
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
