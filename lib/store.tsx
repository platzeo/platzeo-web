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
import { ApiError, api } from "./api";
import type {
  AdminRestaurant,
  AreaRow,
  AdminReservation,
  CreatedReservation,
  ReservationWithGuest,
  ResourceListItem,
  TableRow,
} from "./api-types";
import { adminErrorMessage } from "./admin-errors";
import type { SeriesOutcome } from "./series";
import type { CompletedVisit } from "./table-freed-notice";
import { useAccess } from "@/components/access-provider";
import { todayStr } from "./dates";
import { splitDayList } from "./seated-now";
import { migrateFloorPlanElements } from "./floor-plan-migrate";
import { useRealtime } from "./realtime-client";

/* ── Modal state ─────────────────────────────────────────────────── */
export type ModalState =
  | { type: "none" }
  | { type: "new-reservation"; walkIn?: boolean; tableId?: string; date?: string; time?: string }
  | { type: "reservation-detail"; reservationId: string }
  | { type: "table-form"; table?: Table }
  | { type: "delete-table"; tableId: string; tableName: string };

/* ── New reservation input ───────────────────────────────────────── */
export interface NewReservationData {
  date: string;
  time: string;
  partySize: number;
  /** A guest the restaurant knows, instead of the four fields below. */
  guestId?: string;
  firstName?: string;
  lastName?: string;
  email?: string;
  phone?: string;
  tableId?: string;
  combinedTableIds?: string[];
  requiredTagIds?: string[];
  areaId?: string;
  source: "online" | "phone" | "walkin" | "google" | "api" | "directory";
  occasion?: string;
  notes?: string;
  status: ReservationStatus;
  /** false: no confirmation mail. */
  notifyGuest?: boolean;
  /** Every so many weeks, until a day or without an end. */
  repeat?: { intervalWeeks: number; until: string | null };
}

/** What staff can change on a reservation (PATCH /api/admin/reservations/[id]). */
export interface ReservationChanges {
  date?: string;
  time?: string;
  partySize?: number;
  tableId?: string | null;
  combinedTableIds?: string[];
  notes?: string | null;
  occasion?: string | null;
  /** The number of this booking. */
  phone?: string | null;
  status?: ReservationStatus;
  notifyGuest?: boolean;
  /** The revision on the screen; the server refuses to overwrite a newer change of the same thing. */
  revision?: number;
}

/** What the server says about a change: which mail the guest got, if any. */
export type ReservationUpdateResult = {
  /** The revision after the change. */
  revision?: number;
  /** "payment": a yes to a group that has to leave a card or a deposit first. */
  waitingFor?: string | null;
  guestNotified?: "confirmed" | "declined" | "cancelled" | "changed" | "reopened" | "unconfirmed" | null;
};

/** A short message at the bottom of the screen, optionally with one action. */
export interface AdminNotice {
  id: number;
  text: string;
  tone: "success" | "error";
  action?: { label: string; run: () => void | Promise<void> };
}

/* ── Store shape ─────────────────────────────────────────────────── */
interface AdminStore {
  reservations: Reservation[];
  tables: Table[];
  areas: Area[];
  tags: Tag[];
  restaurant: AdminRestaurant | null;
  loading: boolean;
  error: string | null;
  /** The reservations of the selected day could not be loaded. */
  reservationsError: string | null;
  /** The reservations of the selected day have been loaded at least once. */
  reservationsLoaded: boolean;
  /**
   * Parties that are still seated from an earlier day, while the selected
   * day is today: guests of a service that runs past midnight. They are not
   * in `reservations` (that is the day's own list) and they are still at
   * their tables (lib/seated-now.ts).
   */
  stillSeated: Reservation[];
  refetchReservations: () => Promise<void>;
  /**
   * Every request that waits for an answer, for today and every later day,
   * the earliest visit first: what the bell, the dashboard figure and the
   * request filter of the list count. Independent of the selected day.
   * null: not answered yet, or the request failed (`openRequestsError`).
   */
  openRequests: Reservation[] | null;
  openRequestsError: string | null;
  refetchOpenRequests: () => Promise<void>;
  selectedDate: string;
  setSelectedDate: (date: string) => void;
  /**
   * The day the page on screen shows, set by a page that shows one day (the
   * reservation list). "Neue Reservierung" starts on it. null: no such page.
   */
  viewedDate: string | null;
  setViewedDate: (date: string | null) => void;
  modal: ModalState;
  /** Start with this table, day or time. */
  openNewReservation: (options?: { tableId?: string; date?: string; time?: string } | unknown) => void;
  openNewWalkin: (options?: { tableId?: string } | unknown) => void;
  openReservationDetail: (id: string) => void;
  openTableForm: (table?: Table) => void;
  openDeleteTable: (id: string, name: string) => void;
  closeModal: () => void;
  /** Enters a reservation. The dialog stays open; the caller closes it. */
  addReservation: (data: NewReservationData) => Promise<CreatedReservation & { series?: SeriesOutcome }>;
  /** Changes or cancels one date of a series and all that follow. */
  updateFollowing: (
    reservation: Pick<Reservation, "id" | "seriesId">,
    changes: ReservationChanges,
  ) => Promise<ReservationUpdateResult & { series: SeriesOutcome }>;
  /** Resolves with the answer of the server: which mail the guest got, if any. */
  updateReservationStatus: (
    id: string,
    status: ReservationStatus,
    revision?: number,
    /** What becomes of a deposit, a card on file or a collected fee. */
    money?: { keepPayment?: boolean; refundFee?: boolean },
  ) => Promise<ReservationUpdateResult>;
  /** Change date, time, party size, table, notes or occasion. Resolves with the answer of the server. */
  updateReservation: (id: string, changes: ReservationChanges) => Promise<ReservationUpdateResult>;
  notice: AdminNotice | null;
  showNotice: (notice: Omit<AdminNotice, "id" | "tone"> & { tone?: AdminNotice["tone"] }) => void;
  dismissNotice: () => void;
  /** Resolves to the visits that setting the table free completed (none otherwise). */
  updateTableStatus: (id: string, status: TableStatus) => Promise<CompletedVisit[]>;
  createTable: (data: Record<string, unknown>) => Promise<void>;
  updateTable: (id: string, data: Record<string, unknown>) => Promise<void>;
  updateTablePosition: (
    id: string,
    posX: number,
    posY: number,
  ) => Promise<void>;
  deleteTable: (id: string, options?: { force?: boolean }) => Promise<void>;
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

function presetOf(options: unknown, key: "tableId" | "date" | "time"): string | undefined {
  const value = (options as Record<string, unknown> | null | undefined)?.[key];
  return typeof value === "string" ? value : undefined;
}

/** Truncate "HH:MM:SS" → "HH:MM" */
function fmtTime(t: string) {
  return (t || "").slice(0, 5);
}

function mapTable(apiTable: TableRow & { area?: AreaRow | null }, areaMap: Map<string, string>): Table {
  return {
    id: apiTable.id,
    restaurantId: apiTable.restaurantId,
    name: apiTable.name,
    areaId: apiTable.areaId || null,
    area: apiTable.area?.name || (apiTable.areaId ? areaMap.get(apiTable.areaId) : undefined) || "",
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

function mapResource(apiResource: ResourceListItem): Resource {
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
  apiRes: ReservationWithGuest & Partial<Pick<AdminReservation, "declined" | "withdrawn" | "changeRequest" | "payment">>,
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
    revision: apiRes.revision,
    seriesId: apiRes.seriesId,
    tableId: apiRes.tableId || undefined,
    table: apiRes.table ? mapTable(apiRes.table, areaMap) : undefined,
    combinedTableIds: Array.isArray(apiRes.combinedTableIds) ? apiRes.combinedTableIds : [],
    status: apiRes.status,
    waitingFor: apiRes.waitingFor ?? null,
    payment: apiRes.payment ?? null,
    declined: apiRes.status === "cancelled" && apiRes.declined === true,
    withdrawn: apiRes.status === "cancelled" && apiRes.withdrawn === true,
    offeredUntil: apiRes.status === "pending" ? apiRes.offeredUntil : null,
    guestComingAt: apiRes.guestComingAt,
    changeRequest: apiRes.changeRequest ?? null,
    occasion: apiRes.occasion || undefined,
    phone: apiRes.phone ?? undefined,
    notes: apiRes.notes || undefined,
    customFields: apiRes.customFields || undefined,
    source: apiRes.source,
    createdAt: apiRes.createdAt,
    updatedAt: apiRes.updatedAt ?? apiRes.createdAt,
    // When the party sat down and left: the timer, "seit … Uhr" and the
    // occupancy count from these where they are recorded (S3CD-02).
    seatedAt: apiRes.seatedAt ?? null,
    completedAt: apiRes.completedAt ?? null,
  };
}

/** Maps a reservation row of the admin API to the shape the pages use. */
export function mapApiReservation(
  apiRes: Parameters<typeof mapReservation>[0],
  areaNames: Map<string, string> = new Map(),
): Reservation {
  return mapReservation(apiRes, areaNames);
}

export function AdminProvider({ children }: { children: React.ReactNode }) {
  const { can } = useAccess();
  const [reservations, setReservations] = useState<Reservation[]>([]);
  const [stillSeated, setStillSeated] = useState<Reservation[]>([]);
  const [tables, setTables] = useState<Table[]>([]);
  const [resources, setResources] = useState<Resource[]>([]);
  const [areas, setAreas] = useState<Area[]>([]);
  const [tags, setTags] = useState<Tag[]>([]);
  const [restaurant, setRestaurant] = useState<AdminRestaurant | null>(null);
  const [floorPlanElements, setFloorPlanElements] = useState<FloorPlanElement[]>([]);
  const [tablePresets, setTablePresets] = useState<TablePreset[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reservationsError, setReservationsError] = useState<string | null>(null);
  const [reservationsLoaded, setReservationsLoaded] = useState(false);
  const [openRequests, setOpenRequests] = useState<Reservation[] | null>(null);
  const [openRequestsError, setOpenRequestsError] = useState<string | null>(null);
  const [notice, setNotice] = useState<AdminNotice | null>(null);
  // The restaurant's today, not the day of the browser or of the server that
  // renders the page.
  const [selectedDate, setSelectedDateRaw] = useState(() => todayStr());
  const [modal, setModal] = useState<ModalState>({ type: "none" });
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [viewedDate, setViewedDate] = useState<string | null>(null);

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
          can("resources.read") ? api.admin.listResources().catch(() => [] as ResourceListItem[]) : [],
        ]);
        if (cancelled) return;

        setRestaurant(restaurantData);
        const initialElements = migrateFloorPlanElements(restaurantData?.floorPlanElements);
        lastPersistedFloorPlanRef.current = initialElements;
        setFloorPlanElements(initialElements);
        setTablePresets(restaurantData?.tablePresets ?? []);

        const areaMap = new Map<string, string>();
        (areasData || []).forEach((a) => areaMap.set(a.id, a.name));
        areaMapRef.current = areaMap;
        setAreas(
          (areasData || []).map((a) => ({
            id: a.id,
            restaurantId: a.restaurantId,
            name: a.name,
            isActive: a.isActive,
            isOnlineBookable: a.isOnlineBookable,
            color: a.color ?? null,
          })),
        );

        setTags(
          (tagsData || []).map((t) => ({
            id: t.id,
            restaurantId: t.restaurantId,
            name: t.name,
            sortOrder: t.sortOrder ?? 0,
          })),
        );

        setTables((tablesData || []).map((t) => mapTable(t, areaMap)));
        setResources((resourcesData || []).map((r) => mapResource(r)));
      } catch (err: unknown) {
        if (!cancelled) setError(adminErrorMessage(err, "Die Daten konnten nicht geladen werden."));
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
      setReservationsError(null);
      setReservationsLoaded(false);
      try {
        const data = await api.admin.getReservations(selectedDate, {
          withSeated: selectedDate === todayStr(),
        });
        if (!cancelled) {
          const day = splitDayList(
            (data || []).map((r) => mapReservation(r, areaMapRef.current)),
            selectedDate,
          );
          setReservations(day.ofDay);
          setStillSeated(day.stillSeated);
          setReservationsLoaded(true);
        }
      } catch (err: unknown) {
        // An empty list would look like a day without reservations.
        if (!cancelled) {
          setReservations([]);
          setStillSeated([]);
          setReservationsError(
            adminErrorMessage(err, "Die Reservierungen konnten nicht geladen werden."),
          );
        }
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

  // ── Open requests, whatever day they are for ─────────────────────
  // A failed first load is an error, not "no requests": the bell and the
  // dashboard say so. A failed refresh keeps the list that is on screen.
  const openRequestsRef = useRef<Reservation[] | null>(null);
  const canReadReservations = can("reservations.read");
  const refetchOpenRequests = useCallback(async () => {
    if (!canReadReservations) return;
    try {
      const data = await api.admin.getOpenRequests();
      const list = (data || []).map((r) => mapReservation(r, areaMapRef.current));
      openRequestsRef.current = list;
      setOpenRequests(list);
      setOpenRequestsError(null);
    } catch (err: unknown) {
      if (openRequestsRef.current === null) {
        setOpenRequestsError(adminErrorMessage(err, "Die offenen Anfragen konnten nicht geladen werden."));
      }
    }
  }, [canReadReservations]);
  useEffect(() => {
    void refetchOpenRequests();
  }, [refetchOpenRequests]);

  // ── Helpers to refetch after mutations ────────────────────────────
  const refetchReservations = useCallback(async () => {
    void refetchOpenRequests();
    try {
      const data = await api.admin.getReservations(selectedDate, {
        withSeated: selectedDate === todayStr(),
      });
      const day = splitDayList(
        (data || []).map((r) => mapReservation(r, areaMapRef.current)),
        selectedDate,
      );
      setReservations(day.ofDay);
      setStillSeated(day.stillSeated);
      setReservationsError(null);
      setReservationsLoaded(true);
    } catch {
      /* silent - stale data is acceptable briefly */
    }
  }, [selectedDate, refetchOpenRequests]);

  // ── Notice (confirmation line with an optional undo) ──────────────
  const noticeSeq = useRef(0);
  const showNotice = useCallback(
    (input: Omit<AdminNotice, "id" | "tone"> & { tone?: AdminNotice["tone"] }) => {
      noticeSeq.current += 1;
      setNotice({ id: noticeSeq.current, tone: input.tone ?? "success", text: input.text, action: input.action });
    },
    [],
  );
  const dismissNotice = useCallback(() => setNotice(null), []);
  // A notice that is still showing would lie over the buttons of a dialog
  // that opens now (components/ui/modal.tsx sends the event).
  useEffect(() => {
    const clear = () => setNotice(null);
    window.addEventListener("platzeo:dialog-opened", clear);
    return () => window.removeEventListener("platzeo:dialog-opened", clear);
  }, []);

  const refetchTables = useCallback(async () => {
    try {
      const data = await api.admin.getTables();
      setTables((data || []).map((t) => mapTable(t, areaMapRef.current)));
    } catch {
      /* silent */
    }
  }, []);

  const refetchResources = useCallback(async () => {
    try {
      const data = await api.admin.listResources();
      setResources((data || []).map((r) => mapResource(r)));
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
      } catch (err) {
        // Revert on failure, and say so: a silent jump back looks like a bug.
        showNotice({ tone: "error", text: `Die Position wurde nicht gespeichert. ${adminErrorMessage(err, "")}`.trim() });
        await refetchResources();
      }
    },
    [refetchResources, showNotice],
  );

  // ── Date setter ──────────────────────────────────────────────────
  const setSelectedDate = useCallback((date: string) => {
    setSelectedDateRaw(date);
  }, []);

  const refetchTags = useCallback(async () => {
    try {
      const data = await api.admin.getTags();
      setTags(
        (data || []).map((t) => ({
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
      } catch (err: unknown) {
        return (err instanceof Error && err.message) || "Fehler beim Löschen";
      }
    },
    [refetchTags, refetchTables],
  );

  const refetchAreas = useCallback(async () => {
    try {
      const areasData = await api.admin.getAreas();
      const areaMap = new Map<string, string>();
      (areasData || []).forEach((a) => areaMap.set(a.id, a.name));
      areaMapRef.current = areaMap;
      setAreas(
        (areasData || []).map((a) => ({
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
  // Both are also used directly as click handlers, so the argument may be
  // an event; only an object with a string `tableId` counts.
  // A notice that is still showing would lie over the buttons of the dialog.
  const openNewReservation = useCallback((options?: unknown) => {
    setNotice(null);
    setModal({
      type: "new-reservation",
      tableId: presetOf(options, "tableId"),
      date: presetOf(options, "date"),
      time: presetOf(options, "time"),
    });
  }, []);
  const openNewWalkin = useCallback((options?: unknown) => {
    setNotice(null);
    setModal({ type: "new-reservation", walkIn: true, tableId: presetOf(options, "tableId") });
  }, []);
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
      const { repeat } = data;
      const entry = {
        date: data.date,
        time: data.time,
        partySize: data.partySize,
        guestId: data.guestId,
        guestEmail: data.email,
        guestFirstName: data.firstName,
        guestLastName: data.lastName,
        guestPhone: data.phone,
        tableId: data.tableId || undefined,
        combinedTableIds: data.combinedTableIds,
        requiredTagIds: data.requiredTagIds && data.requiredTagIds.length > 0 ? data.requiredTagIds : undefined,
        areaId: data.areaId || undefined,
        occasion: data.occasion || undefined,
        notes: data.notes || undefined,
        notifyGuest: data.notifyGuest,
      };
      let created: CreatedReservation & { series?: SeriesOutcome };
      if (repeat) {
        const { first, outcome } = await api.admin.createSeries({ ...entry, ...repeat });
        created = { ...first, series: outcome };
      } else {
        created = await api.admin.createReservation({ ...entry, source: data.source, status: data.status });
      }
      await Promise.all([refetchReservations(), refetchTables()]);
      return created;
    },
    [refetchReservations, refetchTables],
  );

  // ── Mutation: update reservation status ──────────────────────────
  const updateReservationStatus = useCallback(
    async (id: string, newStatus: ReservationStatus, revision?: number, money: { keepPayment?: boolean; refundFee?: boolean } = {}) => {
      const answer = await api.admin.updateReservation(id, { status: newStatus, revision, ...money });
      await Promise.all([refetchReservations(), refetchTables()]);
      const result: ReservationUpdateResult = { guestNotified: answer?.guestNotified ?? null, revision: answer?.revision, waitingFor: answer?.waitingFor };
      return result;
    },
    [refetchReservations, refetchTables],
  );

  // ── Mutation: change a reservation (date, time, table, notes, …) ──
  const updateReservation = useCallback(
    async (id: string, changes: ReservationChanges) => {
      const result: ReservationUpdateResult = await api.admin.updateReservation(id, { ...changes });
      await Promise.all([refetchReservations(), refetchTables()]);
      return result;
    },
    [refetchReservations, refetchTables],
  );

  const updateFollowing = useCallback(
    async (reservation: Pick<Reservation, "id" | "seriesId">, changes: ReservationChanges) => {
      const { outcome, guestNotified } = await api.admin
        .updateSeries(reservation.seriesId!, { ...changes, from: reservation.id })
        .catch(async (err: unknown) => {
          // As the route of one reservation does: say what it is like now.
          if (err instanceof ApiError && err.code === "RESERVATION_CHANGED") {
            err.body.reservation = await api.admin.getReservation(reservation.id);
          }
          throw err;
        });
      await Promise.all([refetchReservations(), refetchTables()]);
      return { guestNotified, series: outcome };
    },
    [refetchReservations, refetchTables],
  );

  // ── Mutation: update table status ────────────────────────────────
  const updateTableStatus = useCallback(
    async (id: string, status: TableStatus) => {
      const row = await api.admin.updateTable(id, { status });
      // Freeing a table completes the party seated at it.
      await Promise.all([refetchTables(), refetchReservations()]);
      return (row as { completedVisits?: CompletedVisit[] } | null)?.completedVisits ?? [];
    },
    [refetchTables, refetchReservations],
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
      } catch (err) {
        // Revert on failure, and say so: a silent jump back looks like a bug.
        showNotice({ tone: "error", text: `Die Position des Tisches wurde nicht gespeichert. ${adminErrorMessage(err, "")}`.trim() });
        await refetchTables();
      }
    },
    [refetchTables, showNotice],
  );

  // ── Mutation: delete table ──────────────────────────────────────
  const deleteTable = useCallback(
    async (id: string, options?: { force?: boolean }) => {
      await api.admin.deleteTable(id, options?.force === true);
      await Promise.all([refetchTables(), refetchReservations()]);
      closeModal();
    },
    [refetchTables, refetchReservations, closeModal],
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
      } catch (err) {
        // Revert to the last persisted state — unless a newer commit is
        // already queued, in which case that one will overwrite anyway.
        if (floorPlanPendingRef.current == null) {
          setFloorPlanElements(lastPersistedFloorPlanRef.current);
          showNotice({
            tone: "error",
            text: `Der Raumplan wurde nicht gespeichert, die letzte Änderung ist zurückgenommen. ${adminErrorMessage(err, "")}`.trim(),
          });
        }
      }
    }
    for (const resolve of waiters) resolve();
  }, [showNotice]);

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
      } catch (err: unknown) {
        return (err instanceof Error && err.message) || "Fehler beim Löschen";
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
        reservationsError,
        reservationsLoaded,
        stillSeated,
        refetchReservations,
        openRequests,
        openRequestsError,
        refetchOpenRequests,
        selectedDate,
        setSelectedDate,
        viewedDate,
        setViewedDate,
        modal,
        openNewReservation,
        openNewWalkin,
        openReservationDetail,
        openTableForm,
        openDeleteTable,
        closeModal,
        addReservation,
        updateReservationStatus,
        updateReservation,
        updateFollowing,
        notice,
        showNotice,
        dismissNotice,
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
