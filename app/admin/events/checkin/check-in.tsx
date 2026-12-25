"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { Camera, Loader2 } from "lucide-react";
import { AdminHeader } from "@/components/admin/header";
import { Button } from "@/components/ui/button";
import { adminErrorMessage } from "@/lib/admin-errors";
import { api, ApiError, type CheckedIn } from "@/lib/api";
import { formatDateTime, formatTime, persons } from "../_lib/events";

/** What the browser of most Android phones can do by itself. */
type Detector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type DetectorClass = new (options: { formats: string[] }) => Detector;
const detectorClass = () => (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector ?? null;

const LOOK_EVERY_MS = 250;

type Shown = { ok: true; answer: CheckedIn } | { ok: false; message: string; who: Partial<CheckedIn> | null };

export function CheckIn({ code }: { code: string | null }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [busy, setBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  // Known in the browser only.
  const [canScan, setCanScan] = useState<boolean | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const lastRead = useRef<string | null>(null);

  const send = useCallback(async (read: string, undo = false) => {
    setBusy(true);
    try {
      const answer = await api.admin.checkIn(read, undo);
      setShown(undo ? null : { ok: true, answer });
    } catch (err) {
      setShown({ ok: false, message: adminErrorMessage(err), who: err instanceof ApiError && err.body.signup ? (err.body as Partial<CheckedIn>) : null });
    } finally {
      setBusy(false);
    }
  }, []);

  const first = useRef(true);
  useEffect(() => {
    if (!first.current) return;
    first.current = false;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCanScan(detectorClass() !== null && !!navigator.mediaDevices?.getUserMedia);
    if (!code) return;
    lastRead.current = code;
    void send(code);
  }, [code, send]);

  useEffect(() => {
    if (!scanning) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let over = false;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (over || !video.current) return stream.getTracks().forEach((t) => t.stop());
        video.current.srcObject = stream;
        await video.current.play();
        const detector = new (detectorClass()!)({ formats: ["qr_code"] });
        timer = setInterval(async () => {
          const found = video.current && (await detector.detect(video.current).catch(() => []))[0]?.rawValue;
          // The same code stays in front of the camera for a while.
          if (!found || found === lastRead.current) return;
          lastRead.current = found;
          navigator.vibrate?.(60);
          void send(found);
        }, LOOK_EVERY_MS);
      } catch {
        if (over) return;
        setCameraError("Die Kamera ist nicht erreichbar. Bitte erlauben Sie sie im Browser.");
        setScanning(false);
      }
    })();
    return () => {
      over = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [scanning, send]);

  const who = shown?.ok ? shown.answer : shown?.who;
  return (
    <div className="flex-1 flex flex-col overflow-hidden">
      <AdminHeader title="Einlass" />
      <main className="flex-1 px-4 sm:px-8 py-6 overflow-y-auto">
        <div className="max-w-md mx-auto space-y-6">
          <div aria-live="assertive" className="min-h-40" data-testid="check-in-result">
            {busy ? (
              <p className="flex items-center gap-2 text-sm text-[var(--color-on-surface-variant)]">
                <Loader2 className="w-5 h-5 animate-spin" /> Wird geprüft…
              </p>
            ) : (
              shown && (
                <div className="space-y-1 text-[var(--color-on-surface)] [overflow-wrap:anywhere]">
                  <p
                    className={`font-display text-2xl font-semibold ${
                      shown.ok && !shown.answer.already ? "text-[var(--color-status-confirmed)]" : "text-[var(--color-error)]"
                    }`}
                  >
                    {!shown.ok ? "Nicht gültig" : shown.answer.already ? `Schon benutzt um ${formatTime(shown.answer.already)} Uhr` : "Ist da"}
                  </p>
                  {!shown.ok && <p className="text-base">{shown.message}</p>}
                  {who?.signup && (
                    <>
                      <p className="text-xl font-semibold pt-2">{`${who.signup.firstName} ${who.signup.lastName}`.trim()}</p>
                      <p className="text-xl">{persons(who.signup.partySize)}</p>
                      {shown.ok && shown.answer.payment && <p className="text-base">{shown.answer.payment}</p>}
                      {who.signup.notes && <p className="text-base">{who.signup.notes}</p>}
                    </>
                  )}
                  {who?.event && (
                    <p className="text-sm text-[var(--color-on-surface-variant)]">
                      {who.event.title}, {formatDateTime(who.event.startsAt)} Uhr
                    </p>
                  )}
                  {shown.ok && !shown.answer.already && lastRead.current && (
                    <Button variant="tertiary" className="h-11 px-0" onClick={() => void send(lastRead.current!, true)}>
                      Zurücknehmen
                    </Button>
                  )}
                </div>
              )
            )}
          </div>

          {scanning ? (
            <div className="space-y-3">
              <video ref={video} muted playsInline aria-label="Kamera" className="w-full aspect-square object-cover rounded-md bg-black" />
              <Button variant="secondary" className="w-full h-12" onClick={() => setScanning(false)}>
                Kamera schließen
              </Button>
            </div>
          ) : canScan ? (
            <Button
              className="w-full h-12"
              onClick={() => {
                setCameraError(null);
                setScanning(true);
              }}
            >
              <Camera className="w-5 h-5" /> Codes lesen
            </Button>
          ) : (
            canScan === false && (
              <p className="text-base text-[var(--color-on-surface)]">
                Öffnen Sie die Kamera Ihres Telefons und halten Sie sie auf den Code des Gastes. Der Link darin führt hierher.
              </p>
            )
          )}
          {cameraError && <p role="alert" className="text-sm text-[var(--color-error)]">{cameraError}</p>}
        </div>
      </main>
    </div>
  );
}
