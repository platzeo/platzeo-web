/**
 * A booking that comes in through the public API runs the reserve route of
 * the booking page in this process (lib/api-v1-reservations.ts): the same
 * hours, limits, tables, mails and quota. This tells that route who really
 * asks, so that the activity log names the key or the application, the
 * reservation is marked as coming from the API, and the limit per visitor
 * address does not count a program that has a limit of its own.
 */
import { AsyncLocalStorage } from "node:async_hooks";
import type { Tx } from "@/lib/events";
import type { ApiContext } from "@/lib/permissions/authorize";

/** Called with the reservation in the transaction that makes it, or that finds the standing one. */
export type OnBooked = (tx: Tx, reservationId: string) => Promise<void>;

type Caller = { ctx: ApiContext; onBooked?: OnBooked };

const store = new AsyncLocalStorage<Caller>();

export function runAsApiCaller<T>(caller: Caller, fn: () => Promise<T>): Promise<T> {
  return store.run(caller, fn);
}

/** The API key or token this booking comes from, or null for the booking page. */
export function apiCaller(): Caller | null {
  return store.getStore() ?? null;
}
