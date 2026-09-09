"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Small state helper for save-style actions: exposes `pending`, the last
 * `error` message, and a short-lived `success` key (for "Gespeichert"
 * flashes). The success timer is cleared on unmount so a slow save can't
 * set state on an unmounted component.
 *
 * `run(fn, key)` resolves to `true` on success and `false` on failure — the
 * error is captured into `error` rather than thrown. Pass `key = null` to
 * skip the success flash.
 */
export function useAsyncAction(opts?: { successMs?: number }) {
  const successMs = opts?.successMs ?? 2500;
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
    };
  }, []);

  const flashSuccess = useCallback(
    (key: string = "default") => {
      if (!mountedRef.current) return;
      setSuccess(key);
      if (timerRef.current != null) window.clearTimeout(timerRef.current);
      timerRef.current = window.setTimeout(() => {
        timerRef.current = null;
        if (mountedRef.current) setSuccess(null);
      }, successMs);
    },
    [successMs],
  );

  const clearError = useCallback(() => setError(null), []);

  const run = useCallback(
    async (fn: () => Promise<unknown>, successKey: string | null = "default"): Promise<boolean> => {
      setPending(true);
      setError(null);
      try {
        await fn();
        if (successKey !== null) flashSuccess(successKey);
        return true;
      } catch (err) {
        if (mountedRef.current) {
          setError(err instanceof Error && err.message ? err.message : "Fehler beim Speichern");
        }
        return false;
      } finally {
        if (mountedRef.current) setPending(false);
      }
    },
    [flashSuccess],
  );

  return { pending, error, success, run, flashSuccess, setError, clearError };
}
