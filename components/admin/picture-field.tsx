"use client";

// The picture of an event or an activity in its form: upload, replace,
// remove. It takes the place of a field for the address of a picture on
// another server, which every guest's browser then had to fetch from there
// (finding V2G-604).
//
// The upload route stores the file and answers with its address; the form
// saves that address with everything else. A picture the form is closed
// without saving stays on disk unused.

import { useEffect, useId, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAccess } from "@/components/access-provider";
import { restaurantImagePath } from "@/lib/restaurant-image";

interface PictureFieldProps {
  label: string;
  /** The stored address, or none. */
  value: string | null;
  onChange: (url: string | null) => void;
  /** The upload route, e.g. /api/admin/events/image. */
  endpoint: string;
  /** What the server said about the field when the form was saved. */
  error?: string | null;
  disabled?: boolean;
}

const HINT = "text-xs text-[var(--color-on-surface-variant)] mt-1";

export function PictureField({ label, value, onChange, endpoint, error, disabled = false }: PictureFieldProps) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  // An address from before: a picture on another server or in another
  // restaurant's folder (S2LP-3). Guests no longer see it; the form drops it
  // and says so.
  const [hadForeign, setHadForeign] = useState(false);
  const restaurantId = useAccess().overview.restaurant?.id ?? "";
  const own = restaurantImagePath(value, restaurantId);
  const onChangeRef = useRef(onChange);
  useEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    if (value && !restaurantImagePath(value, restaurantId)) {
      setHadForeign(true);
      onChangeRef.current(null);
    }
  }, [value, restaurantId]);

  async function upload(file: File) {
    setUploading(true);
    setProblem(null);
    try {
      const body = new FormData();
      body.append("file", file);
      const res = await fetch(endpoint, { method: "POST", credentials: "include", body });
      const data: unknown = await res.json().catch(() => null);
      const text = (key: string) => {
        const v = data && typeof data === "object" ? (data as Record<string, unknown>)[key] : null;
        return typeof v === "string" ? v : null;
      };
      const url = text("url");
      if (!res.ok || !url) {
        setProblem(text("error") ?? "Das Bild konnte nicht hochgeladen werden. Bitte versuchen Sie es erneut.");
        return;
      }
      setHadForeign(false);
      onChange(url);
    } catch {
      setProblem("Keine Verbindung. Bitte versuchen Sie es erneut.");
    } finally {
      setUploading(false);
      if (input.current) input.current.value = "";
    }
  }

  const shownError = problem ?? error ?? null;

  return (
    <div>
      <p id={`${id}-label`} className="text-xs font-bold uppercase tracking-[0.05em] text-[var(--color-on-surface-variant)] mb-2">
        {label}
      </p>
      <div className="flex items-center gap-3 flex-wrap">
        {own && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={own} alt="" className="w-24 h-16 rounded-md object-cover bg-[var(--color-surface-container)]" />
        )}
        <input
          ref={input}
          id={`${id}-file`}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-hint`}
          disabled={disabled || uploading}
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void upload(file);
          }}
        />
        <Button
          type="button"
          variant="secondary"
          disabled={disabled || uploading}
          onClick={() => input.current?.click()}
          className="h-11 pointer-fine:h-10"
        >
          {uploading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
          {uploading ? "Wird hochgeladen…" : own ? "Bild ersetzen" : "Bild hochladen"}
        </Button>
        {own && !uploading && (
          <Button
            type="button"
            variant="ghost"
            disabled={disabled}
            onClick={() => {
              setProblem(null);
              onChange(null);
            }}
            className="h-11 pointer-fine:h-10"
          >
            Bild entfernen
          </Button>
        )}
      </div>
      {shownError ? (
        <p className="text-xs text-[var(--color-error)] mt-1" role="alert">
          {shownError}
        </p>
      ) : hadForeign && !own ? (
        <p id={`${id}-hint`} className={HINT}>
          Das bisherige Bild wurde nicht hier hochgeladen und wird Gästen nicht mehr gezeigt. Laden Sie es hier hoch,
          wenn es wieder erscheinen soll.
        </p>
      ) : (
        <p id={`${id}-hint`} className={HINT}>
          JPEG, PNG oder WebP, höchstens 5 MB. Das Bild erscheint auf der Buchungsseite.
        </p>
      )}
    </div>
  );
}
