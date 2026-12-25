"use client";

import { useState, useRef, useCallback } from "react";
import { Upload, X, Loader2, ImageIcon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

interface FileUploadProps {
  currentUrl?: string | null;
  onUpload: (file: File) => Promise<string>;
  onRemove: () => Promise<void>;
  recommendation?: string;
  /** Show the picture whole, for a logo. Otherwise it fills the frame. */
  whole?: boolean;
  accept?: string;
  maxSizeMB?: number;
  className?: string;
}

const ALLOWED_TYPES = ["image/jpeg", "image/png", "image/webp"];

export function FileUpload({
  currentUrl,
  onUpload,
  onRemove,
  recommendation,
  whole = false,
  accept = "image/jpeg,image/png,image/webp",
  maxSizeMB = 5,
  className,
}: FileUploadProps) {
  const [preview, setPreview] = useState<string | null>(currentUrl || null);
  const [uploading, setUploading] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  const validateAndUpload = useCallback(
    async (file: File) => {
      setError(null);

      if (!ALLOWED_TYPES.includes(file.type)) {
        setError("Nur JPEG, PNG und WebP erlaubt.");
        return;
      }

      if (file.size > maxSizeMB * 1024 * 1024) {
        setError(`Maximale Dateigröße: ${maxSizeMB}MB`);
        return;
      }

      setUploading(true);
      try {
        const url = await onUpload(file);
        setPreview(url);
      } catch (err: unknown) {
        setError((err instanceof Error && err.message) || "Upload fehlgeschlagen");
      } finally {
        setUploading(false);
      }
    },
    [onUpload, maxSizeMB]
  );

  const handleDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      setDragOver(false);
      const file = e.dataTransfer.files[0];
      if (file) validateAndUpload(file);
    },
    [validateAndUpload]
  );

  const handleFileChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (file) validateAndUpload(file);
      if (inputRef.current) inputRef.current.value = "";
    },
    [validateAndUpload]
  );

  const handleRemove = useCallback(async () => {
    setError(null);
    setUploading(true);
    try {
      await onRemove();
      setPreview(null);
    } catch (err: unknown) {
      setError((err instanceof Error && err.message) || "Entfernen fehlgeschlagen");
    } finally {
      setUploading(false);
    }
  }, [onRemove]);

  if (preview) {
    return (
      <div className={cn("relative group", className)}>
        <div className="rounded-lg overflow-hidden border border-[var(--color-surface-container)] bg-[var(--color-surface-container-low)]">
          {/* eslint-disable-next-line @next/next/no-img-element -- an upload, brought to size by the server when it was stored */}
          <img
            src={preview}
            alt="Vorschau"
            className={`w-full h-40 ${whole ? "object-contain p-4" : "object-cover"}`}
          />
        </div>
        <div className="absolute top-2 right-2 flex gap-1.5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 pointer-coarse:opacity-100 transition-opacity">
          <button
            onClick={() => inputRef.current?.click()}
            disabled={uploading}
            className="w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md bg-black/60 text-white flex items-center justify-center hover:bg-black/80 transition-colors cursor-pointer"
            title="Ersetzen"
          >
            <Upload className="w-3.5 h-3.5" />
          </button>
          <button
            onClick={handleRemove}
            disabled={uploading}
            className="w-8 h-8 pointer-coarse:w-11 pointer-coarse:h-11 rounded-md bg-black/60 text-white flex items-center justify-center hover:bg-black/80 transition-colors cursor-pointer"
            title="Entfernen"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
        {uploading && (
          <div className="absolute inset-0 rounded-lg bg-black/40 flex items-center justify-center">
            <Loader2 className="w-6 h-6 text-white animate-spin" />
          </div>
        )}
        <input
          ref={inputRef}
          type="file"
          accept={accept}
          onChange={handleFileChange}
          className="hidden"
        />
        {error && (
          <p className="text-xs text-[var(--color-error)] mt-1.5">{error}</p>
        )}
      </div>
    );
  }

  return (
    <div className={className}>
      <div
        onDragOver={(e) => {
          e.preventDefault();
          setDragOver(true);
        }}
        onDragLeave={() => setDragOver(false)}
        onDrop={handleDrop}
        onClick={() => !uploading && inputRef.current?.click()}
        className={cn(
          "border-2 border-dashed rounded-lg p-8 text-center transition-colors cursor-pointer",
          dragOver
            ? "border-[var(--color-primary)] bg-[var(--color-primary)]/5"
            : "border-[var(--color-outline-variant)] hover:border-[var(--color-outline)]"
        )}
      >
        {uploading ? (
          <Loader2 className="w-8 h-8 mx-auto text-[var(--color-outline)] animate-spin" />
        ) : (
          <>
            <ImageIcon className="w-8 h-8 mx-auto text-[var(--color-outline-variant)] mb-2" />
            <p className="text-sm text-[var(--color-on-surface-variant)]">
              Bild hochladen
            </p>
            <Button
              variant="tertiary"
              size="sm"
              className="mt-2"
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                inputRef.current?.click();
              }}
            >
              Datei auswählen
            </Button>
            {recommendation && (
              <p className="text-xs text-[var(--color-outline)] mt-2">
                {recommendation}
              </p>
            )}
          </>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        onChange={handleFileChange}
        className="hidden"
      />
      {error && (
        <p className="text-xs text-[var(--color-error)] mt-1.5">{error}</p>
      )}
    </div>
  );
}
