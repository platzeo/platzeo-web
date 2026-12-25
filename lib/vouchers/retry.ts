/**
 * After a press that takes or gives money, did the server decide? Then the
 * next press is a new one. Everything else says nothing about the first
 * press, which may have come through while its answer got lost: no
 * connection, a server error, signed out meanwhile, too many requests. The
 * next press keeps its id then, and is done once. Pure.
 */
import { ApiError } from "@/lib/api-request";

const SAYS_NOTHING = [401, 403, 408, 429];

export const decided = (err: unknown): boolean => err instanceof ApiError && err.status < 500 && !SAYS_NOTHING.includes(err.status);
