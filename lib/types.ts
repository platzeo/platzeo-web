export type ReservationStatus =
  | "pending"
  | "confirmed"
  | "seated"
  | "completed"
  | "cancelled"
  | "no_show";

export type TableStatus = "free" | "reserved" | "occupied" | "maintenance";

export interface Restaurant {
  id: string;
  slug: string;
  name: string;
  description: string;
  address: string;
  phone: string;
  email: string;
  primaryColor: string;
  logoUrl?: string;
  heroImageUrl?: string;
  openingHours: WeeklyHours;
  bookingSettings: BookingSettings;
  // Booking page customization
  bookingPageActive: boolean;
  deactivationMessage?: string;
  // Design & Layout
  themeMode: string;
  fontFamily: string;
  cornerRadius: number;
  buttonStyle: string;
  heroStyle: string;
  customCss?: string;
  // Content & Text
  pageTitle?: string;
  welcomeText?: string;
  formHeading?: string;
  stepLabels?: { step1?: string; step2?: string; step3?: string };
  confirmationMsg?: string;
  pendingMsg?: string;
  footerText?: string;
  bookingLanguage: string;
  // Form Fields
  phoneVisible: boolean;
  notesVisible: boolean;
  occasionVisible: boolean;
  occasionOptions?: string[];
  customFields?: { id?: string; label: string; type: string; required: boolean; options?: string[] }[];
  termsEnabled: boolean;
  termsUrl?: string;
  newsletterEnabled: boolean;
  newsletterLabel?: string;
  guestCountStyle: string;
  timeSlotStyle: string;
  // Widgets & Social
  ogTitle?: string;
  ogDescription?: string;
  ogImageUrl?: string;
}

export interface WeeklyHours {
  monday:    DayHours;
  tuesday:   DayHours;
  wednesday: DayHours;
  thursday:  DayHours;
  friday:    DayHours;
  saturday:  DayHours;
  sunday:    DayHours;
}

export interface DayHours {
  open: boolean;
  shifts: Shift[];
}

export interface Shift {
  id: string;
  name: string;
  start: string;  // "HH:MM"
  end: string;    // "HH:MM"
  capacity: number;
}

export interface BookingSettings {
  minAdvanceHours: number;
  maxAdvanceDays: number;
  slotIntervalMinutes: number;
  defaultTurnoverMinutes: number;
  turnoverByPartySize: Record<string, number>;
  bufferMinutes: number;
  maxPartySize: number;
  requestModeAbovePartySize?: number;
  confirmationMode: "instant" | "request";
}

export type TableShape = "rect" | "round";
export type TableSize = "sm" | "md" | "lg";

export interface SeatLayout {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface Table {
  id: string;
  restaurantId: string;
  name: string;
  areaId: string | null;
  area: string;
  minCapacity: number;
  maxCapacity: number;
  isOnlineBookable: boolean;
  isCombinable: boolean;
  status: TableStatus;
  tags: string[];
  // Floor plan
  posX: number | null;
  posY: number | null;
  rotation: number;
  shape: TableShape;
  size: TableSize;
  floorWidth: number | null;
  floorHeight: number | null;
  seatLayout: SeatLayout | null;
  // Which other table IDs this can be combined with
  combinableWith: string[];
  // How many seats are lost per combination partner { [tableId]: seatsLost }
  combiSeatsLost: Record<string, number>;
}

// An activity/resource (e.g. billiard, dart) placeable on the floor plan.
// Mirrors the floor-plan-relevant subset of the `resources` table; `floorStatus`
// is derived server-side from current bookings.
export interface Resource {
  id: string;
  restaurantId: string;
  name: string;
  categoryId: string | null;
  quantity: number;
  maxPartySize: number;
  isActive: boolean;
  // Floor plan
  posX: number | null;
  posY: number | null;
  rotation: number;
  floorShape: TableShape;
  floorWidth: number | null;
  floorHeight: number | null;
  floorStatus: TableStatus;
}

// A reusable table template saved by the user. Captures everything that makes
// "the same table" the same — shape, dimensions, seat layout and capacity — so
// it can be re-applied when creating a new table instead of re-entering it.
export interface TablePreset {
  id: string;
  name: string;
  shape: TableShape;
  size: TableSize;
  floorWidth: number | null;
  floorHeight: number | null;
  seatLayout: SeatLayout | null;
  minCapacity: number;
  maxCapacity: number;
  isOnlineBookable: boolean;
  isCombinable: boolean;
}

export interface FloorPoint {
  x: number;
  y: number;
}

export type FloorPlanElement =
  | {
      id: string;
      type: "wall";
      points: FloorPoint[];
      thickness?: number;
    }
  | {
      id: string;
      type: "divider";
      points: FloorPoint[];
    }
  | {
      id: string;
      type: "door";
      x: number;
      y: number;
      width: number;
      angle: number;        // degrees, 0 = horizontal
      flipped?: boolean;    // mirror the swing across the door's local Y axis
      wallId?: string;      // optional anchor (not enforced yet)
    }
  | {
      id: string;
      type: "label";
      x: number;
      y: number;
      text: string;
      fontSize?: number;
      rotation?: number;
    }
  | {
      id: string;
      type: "areaShape";
      areaId: string;
      points: FloorPoint[];
      fillColor?: string;
    };

export type FloorPlanElementType = FloorPlanElement["type"];

export interface Area {
  id: string;
  restaurantId: string;
  name: string;
  isActive: boolean;
  isOnlineBookable: boolean;
  color: string | null;
}

export interface Tag {
  id: string;
  restaurantId: string;
  name: string;
  sortOrder: number;
}

export interface Guest {
  id: string;
  firstName: string;
  lastName: string;
  // Contact data, notes and counters are sent to roles with `guests.read`
  // only; the others get the name.
  email?: string;
  /** On a reservation: whether a mail can reach the guest. Sent to every role. */
  hasEmail?: boolean;
  phone?: string | null;
  notes?: string | null;
  marketingConsent?: boolean;
  noShowCount?: number;
}

export interface Reservation {
  id: string;
  restaurantId: string;
  guestId: string;
  guest: Guest;
  date: string;           // "YYYY-MM-DD"
  time: string;           // "HH:MM"
  partySize: number;
  durationMinutes: number;
  tableId?: string;
  table?: Table;
  /** Every table of a combination (the first is `tableId`); empty for one table. */
  combinedTableIds: string[];
  status: ReservationStatus;
  /** With `cancelled`: a request the restaurant declined, shown as "Abgelehnt". */
  declined?: boolean;
  /**
   * With `cancelled`: a request the guest cancelled or that ran out before
   * anybody confirmed it. Shown as "Storniert"; reopened, it is a request again.
   */
  withdrawn?: boolean;
  occasion?: string;
  notes?: string;
  customFields?: { id?: string; label: string; value: string }[];
  source: "online" | "phone" | "walkin" | "google" | "api";
  createdAt: string;
  /** When the reservation last changed (status, time, table …). */
  updatedAt: string;
  /** When the party sat down; null for parties seated before it was recorded (0067). */
  seatedAt?: string | null;
  /** When the visit was completed; null where it was not recorded (0067). */
  completedAt?: string | null;
}
