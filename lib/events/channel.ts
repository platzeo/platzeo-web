/**
 * The Postgres NOTIFY channel that carries events between server processes,
 * and the shape of its payload. Kept in its own file so the writer
 * (record.ts) and the listener (realtime.ts) do not import each other.
 */
export const EVENTS_CHANNEL = "platzeo_events";

/**
 * Short keys: a NOTIFY payload is limited to 8000 bytes. It carries ids and
 * types only, never names or contact data.
 */
export type NotifyPayload = {
  /**
   * Restaurant; "*" for a close that applies wherever the person is
   * connected; "" for a mail to a guest or a payment, which no stream is about.
   */
  r: string;
  /** Id of the realtime_events row; absent when nothing is published. */
  i?: number;
  /** Topic, action, entity id, entity date, permission needed to receive. */
  t?: string;
  a?: string;
  e?: string | null;
  d?: string | null;
  p?: string;
  /** Close the streams of this user / device / everybody in the restaurant. */
  c?: { u?: string; d?: string; all?: boolean };
  /** Id of a push_outbox row that is ready to be sent. */
  o?: number;
  /** A mail is ready to be sent (restaurant_mail_outbox or guest_mail_outbox). */
  m?: number;
  /** Something has to be asked of Stripe (lib/payments/work.ts). */
  w?: number;
};
