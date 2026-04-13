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
  // Which other table IDs this can be combined with
  combinableWith: string[];
}

export interface Area {
  id: string;
  restaurantId: string;
  name: string;
  isActive: boolean;
  isOnlineBookable: boolean;
}

export interface Guest {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  phone: string;
  notes?: string;
  noShowCount: number;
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
  status: ReservationStatus;
  occasion?: string;
  notes?: string;
  source: "online" | "phone" | "walkin" | "google" | "api";
  createdAt: string;
}
