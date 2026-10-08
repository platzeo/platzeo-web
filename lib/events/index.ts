/**
 * The event pipeline: one call at every point where staff, a guest or the
 * system changes something. See record.ts for what it does and guarantees.
 */
export { recordEvent, recordEvents, type EventInput, type Tx } from "./record";
export { type EventBy } from "./actor";
export { change, diff, initial, shortGuestName, touched, type Change } from "./diff";
export {
  recordReservationChanged,
  recordReservationCreated,
  recordReservationVerified,
} from "./reservations";
