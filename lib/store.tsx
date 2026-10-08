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
  Tag,
  FloorPlanElement,
  TablePreset,
  ReservationStatus,
  TableStatus,
  Resource,
} from "./types";
import { api } from "./api";
import { useAccess } from "@/components/access-provider";
import { todayStr } from "./dates";
import { migrateFloorPlanElements } from "./floor-plan-migrate";
import { useRealtime } from "./realtime-client";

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
  requiredTagIds?: string[];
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
  tags: Tag[];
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
  createTag: (data: Record<string, unknown>) => Promise<Tag>;
  updateTag: (id: string, data: Record<string, unknown>) => Promise<void>;
  deleteTag: (id: string) => Promise<string | null>;
  refetchTags: () => Promise<void>;
  refetchTables: () => Promise<void>;
  resources: Resource[];
  refetchResources: () => Promise<void>;
  updateResource: (id: string, data: Record<string, unknown>) => Promise<void>;
  updateResourcePosition: (
    id: string,
    posX: number,
    posY: number,
  ) => Promise<void>;
  floorPlanElements: FloorPlanElement[];
  updateFloorPlanElements: (elements: FloorPlanElement[]) => Promise<void>;
  tablePresets: TablePreset[];
  saveTablePreset: (preset: TablePreset) => Promise<void>;
  deleteTablePreset: (id: string) => Promise<void>;
  sidebarOpen: boolean;
  setSidebarOpen: (open: boolean) => void;
}

/* ── Context ─────────────────────────────────────────────────────── */
const AdminContext = createContext<AdminStore | null>(null);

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

function mapResource(apiResource: any): Resource {
  return {
    id: apiResource.id,
    restaurantId: apiResource.restaurantId,
    name: apiResource.name,
    categoryId: apiResource.categoryId ?? null,
    quantity: apiResource.quantity ?? 1,
    maxPartySize: apiResource.maxPartySize ?? 1,
    isActive: apiResource.isActive ?? true,
    posX: apiResource.posX ?? null,
    posY: apiResource.posY ?? null,
    rotation: apiResource.rotation ?? 0,
    floorShape: apiResource.floorShape ?? "rect",
    floorWidth: apiResource.floorWidth ?? null,
    floorHeight: apiResource.floorHeight ?? null,
    floorStatus: apiResource.floorStatus ?? "free",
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
    customFields: apiRes.customFields || undefined,
    source: apiRes.source,
    createdAt: apiRes.createdAt,
  };
}

export function AdminProvider({ children }: { children: React.ReactNode }) {
  const { can } = useAccess();
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [restaurant, setRestaurant] = useState<any>(null);
  const [floorPlanElements, setFloorPlanElements] = useState<FloorPlanElement[]>([]);
  const [tablePresets, setTablePresets] = useState<TablePreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  // The restaurant's today, not the day of the browser or of the server that
  // renders the page.
  const [selectedDate, setSelectedDateRaw] = useState(() => todayStr());
  const [modal, setModal] = useState<ModalState>({ type: "none" });
  const [sidebarOpen, setSidebarOpen] = useState(false);

  const areaMapRef = useRef(new Map<string, string>());

  // Floor-plan persistence: commits are debounced into a single PUT, and a
  // failed PUT reverts to the last *successfully persisted* elements (not the
  // page-load snapshot, which goes stale after the first save).
  const lastPersistedFloorPlanRef = useRef<FloorPlanElement[]>([]);
  const floorPlanPendingRef = useRef<FloorPlanElement[] | null>(null);
  const floorPlanSaveTimerRef = useRef<number | null>(null);
  const floorPlanWaitersRef = useRef<Array<() => void>>([]);

  // ── Initial load: restaurant + areas + tables ────────────────────
  useEffect(() => {
    let cancelled = false;
    async function init() {
      try {
        // Only ask for what this person may read; a role without tables or
        // settings would otherwise turn the whole admin into an error page.
        const [restaurantData, areasData, tagsData, tablesData, resourcesData] = await Promise.all([
          can("settings.read") ? api.admin.getRestaurant() : null,
          can("tables.read") ? api.admin.getAreas() : [],
          can("tables.read") ? api.admin.getTags() : [],
          can("tables.read") ? api.admin.getTables() : [],
          can("resources.read") ? api.admin.listResources().catch(() => [] as any[]) : [],
        ]);
        if (cancelled) return;

        setRestaurant(restaurantData);
        const initialElements = migrateFloorPlanElements(restaurantData?.floorPlanElements);
        lastPersistedFloorPlanRef.current = initialElements;
        setFloorPlanElements(initialElements);
        setTablePresets(restaurantData?.tablePresets ?? []);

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
            color: a.color ?? null,
          })),
        );

        setTags(
          (tagsData || []).map((t: any) => ({
            id: t.id,
            restaurantId: t.restaurantId,
            name: t.name,
            sortOrder: t.sortOrder ?? 0,
          })),
        );

        setTables((tablesData || []).map((t: any) => mapTable(t, areaMap)));
        setResources((resourcesData || []).map((r: any) => mapResource(r)));
      } catch (err: any) {
        if (!cancelled) setError(err.message || "Failed to load data");
      }
    }
    init();
    return () => {
      cancelled = true;
    };
    // The permission list is fixed for the lifetime of the page.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── Fetch reservations when selectedDate changes ─────────────────
  useEffect(() => {
    let cancelled = false;
    async function fetchRes() {
      if (!can("reservations.read")) {
        setReservations([]);
        setLoading(false);
        return;
      }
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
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

  const refetchResources = useCallback(async () => {
    try {
      const data = await api.admin.listResources();
      setResources((data || []).map((r: any) => mapResource(r)));
    } catch {
      /* silent */
    }
  }, []);

  // ── Mutation: update resource (floor placement, rotation, …) ─────
  const updateResource = useCallback(
    async (id: string, data: Record<string, unknown>) => {
      await api.admin.updateResource(id, data);
      await refetchResources();
    },
    [refetchResources],
  );

  // ── Mutation: update resource position (floor plan drag) ─────────
  const updateResourcePosition = useCallback(
    async (id: string, posX: number, posY: number) => {
      // Optimistic update
      setResources((prev) =>
        prev.map((r) => (r.id === id ? { ...r, posX, posY } : r)),
      );
      try {
        await api.admin.updateResource(id, { posX, posY });
      } catch {
        // Revert on failure
        await refetchResources();
      }
    },
    [refetchResources],
  );

  // ── Date setter ──────────────────────────────────────────────────
  const setSelectedDate = useCallback((date: string) => {
    setSelectedDateRaw(date);
  }, []);

  const refetchTags = useCallback(async () => {
    try {
      const data = await api.admin.getTags();
      setTags(
        (data || []).map((t: any) => ({
          id: t.id,
          restaurantId: t.restaurantId,
          name: t.name,
          sortOrder: t.sortOrder ?? 0,
        })),
      );
    } catch {
      /* silent */
    }
  }, []);

  const createTag = useCallback(
    async (data: Record<string, unknown>): Promise<Tag> => {
      const created = await api.admin.createTag(data);
      await refetchTags();
      return {
        id: created.id,
        restaurantId: created.restaurantId,
        name: created.name,
        sortOrder: created.sortOrder ?? 0,
      };
    },
    [refetchTags],
  );

  const updateTag = useCallback(
    async (id: string, data: Record<string, unknown>) => {
      await api.admin.updateTag(id, data);
      await refetchTags();
    },
    [refetchTags],
  );

  const deleteTag = useCallback(
    async (id: string): Promise<string | null> => {
      try {
        await api.admin.deleteTag(id);
        await Promise.all([refetchTags(), refetchTables()]);
        return null;
      } catch (err: any) {
        return err.message || "Fehler beim Löschen";
      }
    },
    [refetchTags, refetchTables],
  );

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
          color: a.color ?? null,
        })),
      );
    } catch {
      /* silent */
    }
  }, []);

  // ── Realtime: somebody else changed something ─────────────────────
  // Another browser, the staff app or a guest on the booking page. The event
  // names what changed; the store refetches it. While the stream is down the
  // day's reservations are polled instead (the tables page polls tables).
  useRealtime(["reservation"], () => void refetchReservations(), {
    enabled: can("reservations.read"),
  });
  useRealtime(
    ["table"],
    (change) => {
      void refetchTables();
      if (!change || change.action.startsWith("area.")) void refetchAreas();
      if (!change || change.action.startsWith("tag.")) void refetchTags();
    },
    { enabled: can("tables.read"), pollMs: 0 },
  );
  useRealtime(["resource"], () => void refetchResources(), {
    enabled: can("resources.read"),
    pollMs: 0,
  });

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
        requiredTagIds: data.requiredTagIds && data.requiredTagIds.length > 0 ? data.requiredTagIds : undefined,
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
  // Optimistic local update; the PUT is debounced (trailing, 300ms) so a
  // burst of commits (drag end + snap, undo chains, …) collapses into one
  // request carrying the latest elements.
  const FLOOR_PLAN_SAVE_DEBOUNCE_MS = 300;

  const flushFloorPlanSave = useCallback(async () => {
    floorPlanSaveTimerRef.current = null;
    const elements = floorPlanPendingRef.current;
    floorPlanPendingRef.current = null;
    const waiters = floorPlanWaitersRef.current;
    floorPlanWaitersRef.current = [];
    if (elements) {
      try {
        const updated = await api.admin.updateRestaurant({ floorPlanElements: elements });
        lastPersistedFloorPlanRef.current = elements;
        if (updated) setRestaurant(updated);
      } catch {
        // Revert to the last persisted state — unless a newer commit is
        // already queued, in which case that one will overwrite anyway.
        if (floorPlanPendingRef.current == null) {
          setFloorPlanElements(lastPersistedFloorPlanRef.current);
        }
      }
    }
    for (const resolve of waiters) resolve();
  }, []);

  const updateFloorPlanElements = useCallback(
    (elements: FloorPlanElement[]) => {
      setFloorPlanElements(elements);
      floorPlanPendingRef.current = elements;
      if (floorPlanSaveTimerRef.current != null) {
        window.clearTimeout(floorPlanSaveTimerRef.current);
      }
      return new Promise<void>((resolve) => {
        floorPlanWaitersRef.current.push(resolve);
        floorPlanSaveTimerRef.current = window.setTimeout(() => {
          void flushFloorPlanSave();
        }, FLOOR_PLAN_SAVE_DEBOUNCE_MS);
      });
    },
    [flushFloorPlanSave],
  );

  // Don't lose a pending floor-plan save when the provider unmounts.
  useEffect(() => {
    return () => {
      if (floorPlanSaveTimerRef.current != null) {
        window.clearTimeout(floorPlanSaveTimerRef.current);
        void flushFloorPlanSave();
      }
    };
  }, [flushFloorPlanSave]);

  // ── Mutation: save a table preset (insert or update by id) ───────
  const saveTablePreset = useCallback(
    async (preset: TablePreset) => {
      const next = tablePresets.some((p) => p.id === preset.id)
        ? tablePresets.map((p) => (p.id === preset.id ? preset : p))
        : [...tablePresets, preset];
      setTablePresets(next);
      try {
        const updated = await api.admin.updateRestaurant({ tablePresets: next });
        if (updated) setRestaurant(updated);
      } catch {
        setTablePresets(tablePresets); // revert
      }
    },
    [tablePresets],
  );

  // ── Mutation: delete a table preset ──────────────────────────────
  const deleteTablePreset = useCallback(
    async (id: string) => {
      const next = tablePresets.filter((p) => p.id !== id);
      setTablePresets(next);
      try {
        const updated = await api.admin.updateRestaurant({ tablePresets: next });
        if (updated) setRestaurant(updated);
      } catch {
        setTablePresets(tablePresets); // revert
      }
    },
    [tablePresets],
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
        tags,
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
        createTag,
        updateTag,
        deleteTag,
        refetchTags,
        refetchTables,
        resources,
        refetchResources,
        updateResource,
        updateResourcePosition,
        floorPlanElements,
        updateFloorPlanElements,
        tablePresets,
        saveTablePreset,
        deleteTablePreset,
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
