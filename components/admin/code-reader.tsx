"use client";

/**
 * Reads square codes with the camera of the device, one after the other. The
 * door of an event and the till use it. Where the browser cannot do that,
 * the phone's own camera opens the address in the code.
 */
import { useEffect, useRef, useState } from "react";
import { Camera } from "lucide-react";
import { Button } from "@/components/ui/button";

/** What the browser of most Android phones can do by itself. */
type Detector = { detect(source: HTMLVideoElement): Promise<{ rawValue: string }[]> };
type DetectorClass = new (options: { formats: string[] }) => Detector;
const detectorClass = () => (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector ?? null;

const LOOK_EVERY_MS = 250;
/** Out of view for so long, the same code counts as shown again. */
const GONE_AFTER_MS = 2000;

export function CodeReader({
  label,
  variant = "primary",
  onRead,
  once = false,
  otherwise,
}: {
  label: string;
  variant?: "primary" | "secondary";
  onRead: (text: string) => void;
  /** Closes the camera after the first code. */
  once?: boolean;
  /** Said where the browser cannot read codes. */
  otherwise?: string;
}) {
  const [scanning, setScanning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Known in the browser only.
  const [canScan, setCanScan] = useState<boolean | null>(null);
  const video = useRef<HTMLVideoElement>(null);
  const tell = useRef(onRead);
  useEffect(() => {
    tell.current = onRead;
  });
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCanScan(detectorClass() !== null && !!navigator.mediaDevices?.getUserMedia);
  }, []);

  useEffect(() => {
    if (!scanning) return;
    let stream: MediaStream | null = null;
    let timer: ReturnType<typeof setInterval> | null = null;
    let over = false;
    let inView: { code: string; at: number } | null = null;
    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "environment" } });
        if (over || !video.current) return stream.getTracks().forEach((t) => t.stop());
        video.current.srcObject = stream;
        await video.current.play();
        const detector = new (detectorClass()!)({ formats: ["qr_code"] });
        timer = setInterval(async () => {
          const found = video.current && (await detector.detect(video.current).catch(() => []))[0]?.rawValue;
          if (over) return;
          const now = Date.now();
          const seen = inView;
          if (!found) {
            if (seen && now - seen.at > GONE_AFTER_MS) inView = null;
            return;
          }
          inView = { code: found, at: now };
          // The same code stays in front of the camera for a while.
          if (seen?.code === found && now - seen.at <= GONE_AFTER_MS) return;
          navigator.vibrate?.(60);
          tell.current(found);
          if (once) setScanning(false);
        }, LOOK_EVERY_MS);
      } catch {
        if (over) return;
        setError("Die Kamera ist nicht erreichbar. Bitte erlauben Sie sie im Browser.");
        setScanning(false);
      }
    })();
    return () => {
      over = true;
      if (timer) clearInterval(timer);
      stream?.getTracks().forEach((t) => t.stop());
    };
  }, [scanning, once]);

  if (scanning) {
    return (
      <div className="space-y-3">
        <video ref={video} muted playsInline aria-label="Kamera" className="w-full aspect-square object-cover rounded-md bg-black" />
        <Button type="button" size="lg" variant="secondary" className="w-full" onClick={() => setScanning(false)}>
          Kamera schließen
        </Button>
      </div>
    );
  }
  return (
    <>
      {canScan ? (
        <Button
          type="button"
          variant={variant}
          size="lg"
          className="w-full"
          onClick={() => {
            setError(null);
            setScanning(true);
          }}
        >
          <Camera className="w-5 h-5" /> {label}
        </Button>
      ) : (
        canScan === false && otherwise && <p className="text-base text-[var(--color-on-surface)]">{otherwise}</p>
      )}
      {error && <p role="alert" className="text-sm text-[var(--color-error)]">{error}</p>}
    </>
  );
}
